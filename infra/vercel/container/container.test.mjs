import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertImageReference,
  assertRepository,
  imageReference,
  loginRegistry,
  resolveRuntime,
  stageContainerDeployment,
} from './container.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../../..');
// Mismo parser YAML ya requerido por ESLint, sin agregar dependencias.
const require = createRequire(join(repo, 'apps/frontend/package.json'));
const yaml = createRequire(require.resolve('@eslint/eslintrc/package.json'))('js-yaml');
const repository = 'vcr.vercel.com/team-demo/turnosmart-frontend/frontend';
const digest = `sha256:${'a'.repeat(64)}`;
const gitBash = join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/bin/bash.exe');
const bash = process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash';

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'turnosmart-container-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('VCR autentica sólo el proyecto/equipo y entrega el token temporal por stdin', async () => {
  const env = {
    VERCEL_TOKEN: 'restricted-secret',
    VERCEL_ORG_ID: 'team_fixture',
    VERCEL_PROJECT_ID: 'prj_fixture',
  };
  let requests = 0;
  let logins = 0;
  await loginRegistry(
    env,
    async (url, options) => {
      requests++;
      assert.equal(
        url.href,
        'https://api.vercel.com/projects/prj_fixture/token?teamId=team_fixture',
      );
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer restricted-secret');
      assert.deepEqual(JSON.parse(options.body), { source: 'vercel-cli' });
      assert(options.signal instanceof AbortSignal);
      return { ok: true, json: async () => ({ token: 'temporary-secret' }) };
    },
    (command, args, options) => {
      logins++;
      assert.equal(command, 'docker');
      assert.deepEqual(args, ['login', 'vcr.vercel.com', '--username', 'oidc', '--password-stdin']);
      assert.equal(options.input, 'temporary-secret\n');
      assert(!JSON.stringify(args).includes('secret'));
      assert.equal(options.timeout, 30_000);
      return { status: 0 };
    },
  );
  assert.equal(requests, 1);
  assert.equal(logins, 1);
  const push = readFileSync(join(repo, 'infra/vercel/container/push-image.sh'), 'utf8');
  assert(push.includes('container.mjs" login'));
  assert(!push.includes('npx --yes'));
  assert(push.indexOf('container.mjs" login') < push.indexOf('docker push'));
  assert(push.includes("trap 'docker logout vcr.vercel.com"));
});

test('VCR falla cerrado y sanitiza errores de API, respuesta y Docker', async () => {
  const env = {
    VERCEL_TOKEN: 'restricted-secret',
    VERCEL_ORG_ID: 'team_fixture',
    VERCEL_PROJECT_ID: 'prj_fixture',
  };
  const validResponse = async () => ({
    ok: true,
    json: async () => ({ token: 'temporary-secret' }),
  });
  const cases = [
    [
      async () => {
        throw new Error('restricted-secret');
      },
      () => assert.fail(),
      /red\/timeout/,
    ],
    [
      async () => ({
        ok: false,
        status: 403,
        json: async () => {
          throw new Error('restricted-secret');
        },
      }),
      () => assert.fail(),
      /HTTP 403/,
    ],
    [async () => ({ ok: false, status: 404 }), () => assert.fail(), /HTTP 404/],
    [
      async () => ({
        ok: true,
        json: async () => {
          throw new Error('restricted-secret');
        },
      }),
      () => assert.fail(),
      /respuesta de token/,
    ],
    [async () => ({ ok: true, json: async () => ({}) }), () => assert.fail(), /sin token/],
    [
      validResponse,
      () => ({ status: 1, stderr: 'temporary-secret restricted-secret' }),
      /docker login falló/,
    ],
    [
      validResponse,
      () => ({ status: null, error: new Error('temporary-secret') }),
      /docker login falló/,
    ],
    [
      validResponse,
      () => {
        throw new Error('temporary-secret');
      },
      /ejecutar docker login/,
    ],
  ];
  for (const [request, run, message] of cases) {
    await assert.rejects(loginRegistry(env, request, run), (error) => {
      assert.match(error.message, message);
      assert(!/restricted-secret|temporary-secret/.test(error.message));
      return true;
    });
  }
  for (const key of ['VERCEL_TOKEN', 'VERCEL_ORG_ID', 'VERCEL_PROJECT_ID']) {
    await assert.rejects(
      loginRegistry(
        { ...env, [key]: '' },
        () => assert.fail(),
        () => assert.fail(),
      ),
      new RegExp(key),
    );
  }
});

test('El runtime por defecto es el despliegue nativo y rechaza valores ambiguos', () => {
  assert.equal(resolveRuntime(undefined), 'native');
  assert.equal(resolveRuntime(''), 'native');
  assert.equal(resolveRuntime('native'), 'native');
  assert.equal(resolveRuntime('container'), 'container');
  for (const value of ['Container', 'docker', ' container', 'container\n', 'true'])
    assert.throws(() => resolveRuntime(value), /VERCEL_FRONTEND_RUNTIME/);
});

// Evalúa las expresiones reales del YAML: el subconjunto usado (acceso, && y ||)
// comparte semántica con JavaScript para los inputs choice y strings de estos casos.
function workflowRuntime(target, variables = {}) {
  const { preview, manual } = workflows();
  const job = target === 'automatic-preview' ? preview.jobs.select : manual.jobs.deploy;
  const step = job.steps.find((s) => s.id === 'runtime');
  const expression = step.env.VERCEL_FRONTEND_RUNTIME.replace(/^\$\{\{\s*|\s*\}\}$/g, '');
  const selected = new Function('vars', 'inputs', `return (${expression});`)(variables, { target });
  return resolveRuntime(selected);
}

test('Preview y Production eligen variables independientes; Azure usa Preview', () => {
  for (const [preview, production] of [
    ['container', 'native'],
    ['native', 'container'],
  ]) {
    const vars = {
      VERCEL_FRONTEND_RUNTIME_PREVIEW: preview,
      VERCEL_FRONTEND_RUNTIME_PRODUCTION: production,
      VERCEL_FRONTEND_RUNTIME: 'container',
    };
    assert.equal(workflowRuntime('automatic-preview', vars), preview);
    assert.equal(workflowRuntime('azure', vars), preview);
    assert.equal(workflowRuntime('render', vars), production);
  }
  const productionOnly = { VERCEL_FRONTEND_RUNTIME_PRODUCTION: 'container' };
  assert.equal(workflowRuntime('automatic-preview', productionOnly), 'native');
  assert.equal(workflowRuntime('azure', productionOnly), 'native');
  assert.equal(workflowRuntime('render', productionOnly), 'container');
  const previewOnly = { VERCEL_FRONTEND_RUNTIME_PREVIEW: 'container' };
  assert.equal(workflowRuntime('render', previewOnly), 'native');
  assert.equal(workflowRuntime('automatic-preview', previewOnly), 'container');
});

test('Cada runtime conserva fallback legacy/native y rechaza valores seleccionados inválidos', () => {
  for (const target of ['automatic-preview', 'render', 'azure']) {
    assert.equal(workflowRuntime(target), 'native');
    assert.equal(workflowRuntime(target, { VERCEL_FRONTEND_RUNTIME: 'container' }), 'container');
    assert.equal(workflowRuntime(target, { VERCEL_FRONTEND_RUNTIME: 'native' }), 'native');
    const key =
      target === 'render'
        ? 'VERCEL_FRONTEND_RUNTIME_PRODUCTION'
        : 'VERCEL_FRONTEND_RUNTIME_PREVIEW';
    assert.equal(
      workflowRuntime(target, { [key]: '', VERCEL_FRONTEND_RUNTIME: 'container' }),
      'container',
    );
    assert.equal(
      workflowRuntime(target, { [key]: 'native', VERCEL_FRONTEND_RUNTIME: 'container' }),
      'native',
    );
    assert.equal(
      workflowRuntime(target, { [key]: 'native', VERCEL_FRONTEND_RUNTIME: 'invalid' }),
      'native',
    );
    for (const value of ['Container', 'docker', ' native', 'false'])
      assert.throws(() =>
        workflowRuntime(target, { [key]: value, VERCEL_FRONTEND_RUNTIME: 'native' }),
      );
    assert.throws(() => workflowRuntime(target, { VERCEL_FRONTEND_RUNTIME: 'invalid' }));
  }
});

test('Solo se acepta el repositorio VCR del proyecto, sin tag ni digest', () => {
  assert.equal(assertRepository(repository), repository);
  for (const value of [
    undefined,
    '',
    'vcr.vercel.com/team/project',
    `${repository}:latest`,
    `${repository}@${digest}`,
    'ghcr.io/team/project/frontend',
    'vcr.vercel.com.attacker.example/team/project/frontend',
    'https://vcr.vercel.com/team/project/frontend',
    'vcr.vercel.com/Team/project/frontend',
    'vcr.vercel.com/team/project/frontend/extra',
  ])
    assert.throws(() => assertRepository(value), /VERCEL_VCR_IMAGE/);
});

test('La referencia desplegada es el digest publicado en el repositorio esperado', () => {
  assert.equal(
    imageReference(repository, [`other.example/x@${digest}`, `${repository}@${digest}`]),
    `${repository}@${digest}`,
  );
  assert.throws(() => imageReference(repository, []), /único digest/);
  assert.throws(() => imageReference(repository, [`${repository}:latest`]), /único digest/);
  assert.throws(
    () =>
      imageReference(repository, [
        `${repository}@${digest}`,
        `${repository}@sha256:${'b'.repeat(64)}`,
      ]),
    /único digest/,
  );
  assert.throws(() => imageReference(repository, null), /RepoDigests/);
  assert.throws(() => assertImageReference(`${repository}:latest`, repository), /digest/);
  assert.throws(
    () => assertImageReference(`vcr.vercel.com/x/y/z@${digest}`, repository),
    /VERCEL_VCR_IMAGE/,
  );
});

test('El contexto subido a Vercel contiene solo FROM por digest y el preset Container', (t) => {
  const out = join(temp(t), 'stage');
  stageContainerDeployment(repo, out, `${repository}@${digest}`, repository);
  const app = join(out, 'apps/frontend');
  const dockerfile = readFileSync(join(app, 'Dockerfile.vercel'), 'utf8');
  const instructions = dockerfile.split('\n').filter((line) => line && !line.startsWith('#'));
  assert.deepEqual(instructions, [`FROM ${repository}@${digest}`]);
  const config = JSON.parse(readFileSync(join(app, 'vercel.json'), 'utf8'));
  assert.equal(config.framework, 'container');
  assert.equal(config.git.deploymentEnabled, false);
  for (const key of ['installCommand', 'buildCommand', 'outputDirectory', 'functions'])
    assert(!Object.hasOwn(config, key), `Clave no aplicable al preset Container: ${key}`);
  assert.throws(
    () => stageContainerDeployment(repo, out, `${repository}@${digest}`, repository),
    /ya existe/,
  );
  assert.throws(
    () => stageContainerDeployment(repo, join(out, 'x'), `${repository}:latest`, repository),
    /digest/,
  );
});

test('El Dockerfile de produccion conserva Node 22, multi-stage, usuario no root y PORT', () => {
  const dockerfile = readFileSync(join(repo, 'infra/frontend/Dockerfile'), 'utf8');
  assert.match(dockerfile, /^ARG NODE_IMAGE=node:22-bookworm-slim@sha256:[a-f0-9]{64}$/m);
  assert.deepEqual(
    [...dockerfile.matchAll(/^FROM \S+ AS (\w+)$/gm)].map((match) => match[1]),
    ['base', 'dependencies', 'build', 'runtime'],
  );
  assert.match(dockerfile, /^USER node$/m);
  assert.match(dockerfile, /HOSTNAME=0\.0\.0\.0 PORT=3000/);
  // Solo configuracion publica como ARG; nunca secretos.
  for (const [, name] of dockerfile.matchAll(/^ARG (\w+)/gm))
    assert(name === 'NODE_IMAGE' || name.startsWith('NEXT_PUBLIC_'), `ARG no publico: ${name}`);
  const build = readFileSync(join(repo, 'infra/frontend/build-image.sh'), 'utf8');
  assert(build.includes('--file "$root/infra/frontend/Dockerfile"'));
  for (const [, name] of build.matchAll(/^\s+--build-arg (\S+)/gm))
    assert.match(name, /^NEXT_PUBLIC_[A-Z_]+$/, 'Los build args solo pasan nombres publicos');
  assert(build.includes('--read-only --cap-drop=ALL'));
  assert(build.includes('check-runtime.mjs'));
});

function workflows() {
  const load = (name) => yaml.load(readFileSync(join(repo, '.github/workflows', name), 'utf8'));
  return { preview: load('frontend-preview.yml'), manual: load('frontend-deploy.yml') };
}

test('Preview en contenedor: build sin secretos, Trivy y push solo en deploy confiable', () => {
  const { preview } = workflows();
  const { select, build, deploy } = preview.jobs;
  const runtime = select.steps.find((step) => step.id === 'runtime');
  assert.equal(
    runtime.env.VERCEL_FRONTEND_RUNTIME,
    "${{ vars.VERCEL_FRONTEND_RUNTIME_PREVIEW || vars.VERCEL_FRONTEND_RUNTIME || 'native' }}",
  );
  assert.equal(select.outputs.runtime, '${{ steps.runtime.outputs.value }}');
  const image = build.steps.find((step) => step.id === 'image');
  assert.equal(image.if, "needs.select.outputs.runtime == 'container'");
  assert(image.run.includes('infra/frontend/build-image.sh'));
  assert(!JSON.stringify(build).includes('secrets.'));
  assert(!JSON.stringify(build).includes('trivy'));
  assert.deepEqual(build.permissions, { contents: 'read' });
  const native = build.steps.find((step) => step.name === 'Build and verify prebuilt');
  assert.equal(native.if, "needs.select.outputs.runtime != 'container'");
  const index = (predicate) => deploy.steps.findIndex(predicate);
  const trivy = index((step) => step.id === 'trivy');
  const revision = index((step) => step.id === 'revision');
  const push = index((step) => step.id === 'image');
  const upload = index((step) => step.id === 'upload');
  assert(trivy >= 0 && trivy < revision && revision < push && push < upload);
  assert(deploy.steps[trivy].run.startsWith('bash infra/security/trivy-scan.sh'));
  assert.equal(deploy.steps[trivy].env, undefined, 'Trivy no recibe secretos');
  assert.equal(deploy.steps[push].env.IMAGE_ID, '${{ needs.build.outputs.image_id }}');
  assert.equal(deploy.steps[push].env.IMAGE_TAG, '${{ needs.select.outputs.sha }}');
  // Sin id-token: el login a VCR usa el mismo VERCEL_TOKEN del environment.
  assert.deepEqual(deploy.permissions, {
    contents: 'read',
    'pull-requests': 'read',
    actions: 'read',
  });
  assert.equal(deploy.environment.name, 'vercel-preview');
  assert.equal(
    deploy.environment.url,
    '${{ steps.preview-alias.outputs.url || steps.revision.outputs.existing || steps.upload.outputs.url }}',
  );
  assert.equal(
    deploy.concurrency.group,
    "vercel-preview-mutation-${{ needs.select.outputs.pr || 'dev' }}",
  );
});

test('Production en contenedor conserva verificacion publicada, backend y promote', () => {
  const { manual } = workflows();
  const steps = manual.jobs.deploy.steps;
  const at = (name) => steps.findIndex((step) => step.name === name || step.id === name);
  const order = [
    'runtime',
    'Verify Vercel identity and project access',
    'image-build',
    'Check current revision',
    'image',
    'upload',
    'Verify published bundle',
    'Verify Production backend before promotion',
    'Check current Production branch before promotion',
    'Promote Production',
  ].map(at);
  assert(
    order.every((value, i) => value >= 0 && (i === 0 || value > order[i - 1])),
    `${order}`,
  );
  const scan = steps[at('image-build')];
  assert(scan.run.includes('deploy-config.mjs prepare'));
  assert(scan.run.indexOf('build-image.sh') < scan.run.indexOf('trivy-scan.sh'));
  assert(!Object.hasOwn(scan.env, 'VERCEL_TOKEN'));
  assert.equal(steps[at('image')].env.IMAGE_TAG, '${{ github.sha }}');
  assert.match(steps[at('Verify published bundle')].env.PUBLISHED_STATIC_DIR, /container-static/);
  assert.deepEqual(manual.jobs.deploy.permissions, { contents: 'read', actions: 'read' });
  for (const name of [
    'Revalidate Production candidate after queue',
    'Verify Production backend before build',
  ]) {
    assert(at(name) >= 0 && at(name) < at('image-build'), `Falta el control previo: ${name}`);
  }
  assert.deepEqual(manual.jobs.deploy.concurrency, {
    group: "vercel-${{ inputs.target == 'azure' && 'checkpoint' || 'production' }}",
    'cancel-in-progress': false,
    queue: 'max',
  });
});

test('Upload en contenedor despliega el contexto verificado, sin --prebuilt ni codigo fuente', (t) => {
  const { preview, manual } = workflows();
  for (const [label, upload, environment] of [
    ['preview', preview.jobs.deploy.steps.find((step) => step.id === 'upload'), 'preview'],
    ['production', manual.jobs.deploy.steps.find((step) => step.id === 'upload'), 'production'],
  ]) {
    const root = temp(t);
    const stage = join(root, 'stage');
    mkdirSync(join(stage, 'apps/frontend'), { recursive: true });
    writeFileSync(join(stage, 'apps/frontend/Dockerfile.vercel'), `FROM ${repository}@${digest}\n`);
    const stubs = `
      npx() {
        printf '%s|%s\\n' "$PWD" "$*" >> "$LOG"
        printf '%s\\n' 'https://fixture-container.vercel.app'
      }
    `;
    const run = (extra) =>
      spawnSync(
        bash,
        ['--noprofile', '--norc', '-euo', 'pipefail', '-c', `${stubs}\n${upload.run}`],
        {
          cwd: root,
          env: {
            ...process.env,
            DEPLOY_TARGET: environment,
            VERCEL_TOKEN: 'fixture-token',
            VERCEL_ORG_ID: 'team_fixture',
            VERCEL_PROJECT_ID: 'prj_fixture',
            VERCEL_CLI_VERSION: '65.9.0',
            GITHUB_REPOSITORY_ID: '42',
            GITHUB_SHA: 'b'.repeat(40),
            PR_NUMBER: '7',
            PR_SHA: 'b'.repeat(40),
            GITHUB_OUTPUT: join(root, 'output.log'),
            LOG: join(root, 'commands.log'),
            FRONTEND_RUNTIME: 'container',
            ...extra,
          },
          encoding: 'utf8',
          timeout: 10000,
        },
      );
    const missing = run({ CONTAINER_STAGE: '' });
    assert.notEqual(missing.status, 0, label);
    assert.match(missing.stderr, /contexto del contenedor/);
    assert(!existsSync(join(root, 'commands.log')));
    const result = run({ CONTAINER_STAGE: stage });
    assert.equal(result.status, 0, result.stderr);
    const [command] = readFileSync(join(root, 'commands.log'), 'utf8').trim().split('\n');
    const [cwd, args] = command.split('|');
    assert.equal(cwd.replace(/\\/g, '/').split('/').pop(), 'stage');
    assert.match(args, /deploy --archive=tgz --meta turnosmartRuntime=container --yes/);
    assert(!args.includes('--prebuilt'));
    assert.match(args, /--token=fixture-token/);
    if (environment === 'production') {
      assert.match(args, /--prod --skip-domain/);
      assert.match(args, new RegExp(`turnosmartMergeSha=${'b'.repeat(40)}`));
    } else {
      assert.match(args, /--environment=preview/);
      assert.match(args, /turnosmartPullRequest=42-7/);
      assert.match(args, new RegExp(`turnosmartMergeSha=${'b'.repeat(40)}`));
    }
    assert.match(
      readFileSync(join(root, 'output.log'), 'utf8'),
      /url=https:\/\/fixture-container\.vercel\.app/,
    );
  }
});
