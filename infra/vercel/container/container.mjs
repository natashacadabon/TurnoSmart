// Vercel Container Runtime (beta): utilidades confiables para los workflows de Vercel.
// No construyen ni ejecutan la imagen; sólo validan datos y generan el contexto mínimo
// que Vercel recibe: un Dockerfile.vercel que referencia por digest la imagen ya
// verificada (smoke + Trivy) y el vercel.json del preset Container.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RUNTIMES = ['native', 'container'];
const repositoryPattern = /^vcr\.vercel\.com(?:\/[a-z0-9](?:[a-z0-9._-]{0,126}[a-z0-9])?){3}$/;
const digestPattern = /^sha256:[a-f0-9]{64}$/;

/** Variable de repositorio VERCEL_FRONTEND_RUNTIME; vacía equivale al despliegue nativo. */
export function resolveRuntime(value) {
  const runtime = value === undefined || value === '' ? 'native' : value;
  assert(
    RUNTIMES.includes(runtime),
    'VERCEL_FRONTEND_RUNTIME debe ser native, container o estar vacía',
  );
  return runtime;
}

/** Repositorio VCR del proyecto: vcr.vercel.com/<team-slug>/<project>/<repositorio>, sin tag. */
export function assertRepository(repository) {
  assert(
    typeof repository === 'string' && repositoryPattern.test(repository),
    'VERCEL_VCR_IMAGE debe ser vcr.vercel.com/<equipo>/<proyecto>/<repositorio>, sin tag ni digest',
  );
  return repository;
}

// Mismo endpoint y usuario que `vercel@65.9.0 vcr login docker`.
// Evita su resolución global de --scope vía /user, incompatible con tokens de proyecto.
export async function loginRegistry(env, request = fetch, run = spawnSync) {
  assert(env.VERCEL_TOKEN, 'Falta VERCEL_TOKEN');
  assert(/^team_[a-z0-9]+$/i.test(env.VERCEL_ORG_ID ?? ''), 'VERCEL_ORG_ID inválido');
  assert(/^prj_[a-z0-9]+$/i.test(env.VERCEL_PROJECT_ID ?? ''), 'VERCEL_PROJECT_ID inválido');
  const url = new URL(`https://api.vercel.com/projects/${env.VERCEL_PROJECT_ID}/token`);
  url.searchParams.set('teamId', env.VERCEL_ORG_ID);
  let response;
  try {
    response = await request(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'vercel-cli' }),
    });
  } catch {
    throw new Error('VCR: fallo de red/timeout al solicitar el token del proyecto');
  }
  assert(
    response.ok,
    `VCR: token de proyecto rechazado (HTTP ${response.status}); revisar acceso al proyecto`,
  );
  let token;
  try {
    ({ token } = await response.json());
  } catch {
    throw new Error('VCR: respuesta de token inválida');
  }
  assert(
    typeof token === 'string' && token.length > 0 && !/\s/.test(token),
    'VCR: respuesta sin token válido',
  );
  let result;
  try {
    result = run('docker', ['login', 'vcr.vercel.com', '--username', 'oidc', '--password-stdin'], {
      input: `${token}\n`,
      encoding: 'utf8',
      timeout: 30_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch {
    throw new Error('VCR: no se pudo ejecutar docker login');
  }
  assert(!result.error && result.status === 0, 'VCR: docker login falló; no se publicó la imagen');
}

/** Elige el digest publicado en el repositorio esperado a partir de RepoDigests de Docker. */
export function imageReference(repository, repoDigests) {
  assertRepository(repository);
  assert(Array.isArray(repoDigests), 'RepoDigests inválido');
  const matches = repoDigests.filter(
    (entry) =>
      typeof entry === 'string' &&
      entry.startsWith(`${repository}@`) &&
      digestPattern.test(entry.slice(repository.length + 1)),
  );
  assert.equal(new Set(matches).size, 1, 'Se esperaba un único digest publicado en VCR');
  return matches[0];
}

export function assertImageReference(reference, repository) {
  assertRepository(repository);
  assert(
    typeof reference === 'string' &&
      reference.startsWith(`${repository}@`) &&
      digestPattern.test(reference.slice(repository.length + 1)),
    'La imagen debe pertenecer a VERCEL_VCR_IMAGE y estar fijada por digest sha256',
  );
  return reference;
}

/**
 * Genera el directorio que sube `vercel deploy`. Reproduce el Root Directory del
 * proyecto (apps/frontend) para no cambiar Project Settings entre runtimes.
 */
export function stageContainerDeployment(root, out, reference, repository) {
  assertImageReference(reference, repository);
  const target = resolve(out);
  assert(!existsSync(target), 'El directorio de despliegue del contenedor ya existe');
  const app = join(target, 'apps/frontend');
  mkdirSync(app, { recursive: true });
  writeFileSync(
    join(app, 'Dockerfile.vercel'),
    [
      '# Generado por GitHub Actions; no editar ni versionar.',
      '# Imagen de infra/frontend/Dockerfile ya verificada (smoke + Trivy) y fijada por digest.',
      `FROM ${reference}`,
      '',
    ].join('\n'),
  );
  copyFileSync(join(root, 'infra/vercel/container/vercel.json'), join(app, 'vercel.json'));
  return target;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, ...args] = process.argv.slice(2);
  const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
  try {
    if (command === 'runtime') {
      console.log(`value=${resolveRuntime(process.env.VERCEL_FRONTEND_RUNTIME)}`);
    } else if (command === 'login') {
      await loginRegistry(process.env);
    } else if (command === 'repository') {
      console.log(assertRepository(process.env.VERCEL_VCR_IMAGE));
    } else if (command === 'digest-ref') {
      console.log(imageReference(process.env.VERCEL_VCR_IMAGE, JSON.parse(args[0] ?? 'null')));
    } else if (command === 'stage') {
      assert(args[0] && args[1], 'Uso: container.mjs stage <imagen@sha256:...> <directorio>');
      console.log(stageContainerDeployment(root, args[1], args[0], process.env.VERCEL_VCR_IMAGE));
    } else {
      throw new Error('Comando desconocido: runtime | login | repository | digest-ref | stage');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
