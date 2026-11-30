import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';

assert.equal(process.platform, 'linux');
assert.equal(process.versions.node.split('.')[0], '22');
assert.equal(process.getuid(), 1000);
assert.equal(process.getgid(), 1000);
const app = join(process.cwd(), 'apps/frontend');
const require = createRequire(join(app, 'package.json'));
assert(existsSync(join(app, 'server.js')));
assert(existsSync(join(app, 'public')));
assert(existsSync(join(app, '.next/static')));
assert(require('next/package.json').version.startsWith('16.'));
for (const file of [
  'apps/backend',
  'apps/frontend/src',
  'apps/frontend/scripts',
  'apps/frontend/e2e',
  'apps/frontend/.next/standalone',
  '.git',
  '.husky',
  '/usr/local/bin/npm',
  '/usr/local/bin/npx',
  '/usr/local/bin/yarn',
  '/usr/local/bin/corepack',
  '/usr/bin/apt',
  '/usr/bin/apt-get',
  '/usr/bin/dpkg',
  '/usr/bin/gcc',
  '/usr/bin/g++',
  '/usr/bin/make',
  '/usr/local/bin/pnpm',
  '/usr/local/bin/pnpx',
])
  assert(!existsSync(file), `Archivo innecesario: ${file}`);
function inspect(dir) {
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (file.isSymbolicLink()) continue;
    const path = join(dir, file.name);
    assert(!/^\.env(?:\.|$)/.test(file.name), 'No debe haber archivos de entorno');
    if (file.isDirectory()) inspect(path);
    else if (file.name === 'package.json') {
      const { name } = JSON.parse(readFileSync(path, 'utf8'));
      assert(
        ![
          'typescript',
          'eslint',
          'vitest',
          'tsx',
          '@playwright/test',
          'playwright',
          'prisma',
          '@prisma/client',
        ].includes(name),
        `Dependencia innecesaria: ${name}`,
      );
    }
  }
}
inspect(process.cwd());
assert.throws(
  () => writeFileSync('/home/node/readonly-probe', 'x'),
  (error) => error.code === 'EROFS',
  'Ejecutar con --read-only',
);

const port = 43128;
let logs = '';
const child = spawn(process.execPath, ['start.mjs'], {
  env: {
    PATH: process.env.PATH,
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    HOSTNAME: '0.0.0.0',
    PORT: String(port),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (data) => {
  logs += data;
});
child.stderr.on('data', (data) => {
  logs += data;
});
try {
  let health;
  for (let attempt = 0; attempt < 150; attempt++) {
    if (child.exitCode !== null) throw new Error(`Servidor terminó: ${logs.slice(-1500)}`);
    health = await fetch(`http://127.0.0.1:${port}/login`).catch(() => null);
    if (health?.ok) break;
    await setTimeout(100);
  }
  assert(health?.ok, `No escucha en PORT: ${logs.slice(-1500)}`);
  const cache = join(app, '.next/cache/smoke');
  mkdirSync(cache, { recursive: true });
  writeFileSync(join(cache, 'probe'), 'cache local');
  rmSync(cache, { recursive: true });
  const html = await health.text();
  assert(html.includes('Iniciá sesión'));
  // El manifiesto del build define el alcance de cada rama: toda página estática compilada
  // debe responder 200, incluidas las que agreguen ramas futuras.
  const built = new Set(
    Object.values(
      JSON.parse(readFileSync(join(app, '.next/app-path-routes-manifest.json'), 'utf8')),
    ).filter((path) => !path.includes('[') && !path.split('/').some((s) => s.startsWith('_'))),
  );
  // Núcleo común a todas las ramas: su ausencia es una regresión, no un cambio de alcance.
  const core = [
    '/',
    '/login',
    '/onboarding',
    '/admin',
    '/customers',
    '/services',
    '/settings',
    '/notifications',
    '/turno/gestionar',
    '/favicon.ico',
  ];
  // Módulo de identidad (dev desde #57): se exige completo o ausente, nunca parcial.
  const identity = ['/register', '/forgot-password', '/reset-password', '/auth/callback'];
  for (const path of core) assert(built.has(path), `Ruta esencial ausente del build: ${path}`);
  const identityBuilt = identity.filter((path) => built.has(path));
  assert(
    identityBuilt.length === 0 || identityBuilt.length === identity.length,
    `Módulo de identidad incompleto: ${identityBuilt.join(', ')}`,
  );
  for (const path of built) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`);
    assert.equal(response.status, 200, `Ruta compilada: ${path}`);
  }
  // Fuera del alcance de la rama, el módulo no debe quedar servido por otra vía.
  for (const path of identity.filter((path) => !built.has(path)))
    assert.equal((await fetch(`http://127.0.0.1:${port}${path}`)).status, 404, path);
  const assets = [...html.matchAll(/(?:src|href)="([^\"]*\/_next\/static\/[^\"]+)"/g)].map(
    (match) => match[1],
  );
  assert(
    assets.some((path) => path.includes('.js')),
    'Faltan scripts del cliente',
  );
  assert(
    assets.some((path) => path.includes('.css')),
    'Faltan estilos',
  );
  for (const path of [...new Set(assets)].slice(0, 8)) {
    const response = await fetch(
      new URL(path.replaceAll('&amp;', '&'), `http://127.0.0.1:${port}`),
    );
    assert.equal(response.status, 200, `Asset: ${path}`);
  }
  for (const path of ['/.env', '/package.json', '/ruta-inexistente-smoke'])
    assert.equal((await fetch(`http://127.0.0.1:${port}${path}`)).status, 404);
} finally {
  if (child.exitCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    const [code] = await Promise.race([
      exited,
      setTimeout(30000, undefined, { ref: false }).then(() => {
        child.kill('SIGKILL');
        throw new Error('SIGTERM excedió 30 segundos');
      }),
    ]);
    // Next 16 drena solicitudes/callbacks y termina con 128 + SIGTERM (15).
    assert.equal(code, 143, 'SIGTERM debe completar el cierre nativo de Next');
  }
}
assert(!/EROFS|EACCES/.test(logs), 'El servidor intentó escribir fuera de la caché permitida');
console.log(
  'Frontend Docker: Node 22, UID/GID 1000, standalone, readonly/cache, rutas, assets y SIGTERM aprobados; sin proveedores remotos.',
);
