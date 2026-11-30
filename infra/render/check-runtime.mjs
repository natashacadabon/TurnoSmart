import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';

assert.equal(process.platform, 'linux');
assert.equal(process.versions.node.split('.')[0], '22');
const productionImage = process.argv.includes('--production-image');
if (productionImage) {
  assert.equal(process.getuid(), 1000, 'La imagen debe ejecutar como node (UID 1000)');
  for (const path of [
    'apps/frontend',
    'apps/backend/src',
    'apps/backend/test',
    'apps/backend/prisma',
    'apps/backend/scripts',
    '.git',
    '.husky',
    'package-lock.json',
    'node_modules/typescript',
    'node_modules/prisma',
    'node_modules/tsx',
    'node_modules/eslint',
    'node_modules/@playwright',
    'node_modules/next',
    '/usr/local/bin/npm',
    '/usr/local/bin/npx',
    '/usr/local/bin/yarn',
  ])
    assert(!existsSync(path), `Artefacto innecesario en runtime: ${path}`);
  function inspect(dir) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (item.isSymbolicLink()) continue;
      const path = join(dir, item.name);
      assert(!/^\.env(?:\.|$)/.test(item.name), `Archivo de entorno en imagen: ${path}`);
      if (item.isFile() && item.name === 'package.json') {
        const { name } = JSON.parse(readFileSync(path, 'utf8'));
        assert(
          ![
            'typescript',
            'prisma',
            'tsx',
            'eslint',
            'vitest',
            'playwright',
            '@playwright/test',
            'next',
          ].includes(name),
          `Dependencia de desarrollo en runtime: ${name}`,
        );
      }
      if (item.isDirectory()) inspect(path);
    }
  }
  inspect(process.cwd());
}
const require = createRequire(join(process.cwd(), 'apps/backend/package.json'));
assert.equal(require('@turnosmart/shared').SLOT_INTERVAL_MINUTES, 15);
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient({
  datasourceUrl: 'postgresql://smoke:smoke@127.0.0.1:1/smoke?connect_timeout=1',
});
try {
  // P1001 demuestra que el motor Linux cargo: no es un error de binario ausente.
  await assert.rejects(db.$connect(), (error) => error.errorCode === 'P1001');
} finally {
  await db.$disconnect();
}
const port = 43129;
const child = spawn(
  productionImage ? process.execPath : 'npm',
  productionImage ? ['apps/backend/dist/index.js'] : ['run', 'start:render'],
  {
    detached: true,
    stdio: 'ignore',
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      PORT: String(port),
      DATABASE_URL: 'postgresql://smoke:smoke@127.0.0.1:1/smoke?connect_timeout=1',
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_ANON_KEY: 'smoke-not-a-secret',
      CORS_ORIGIN: 'https://turnosmart-demo.vercel.app',
      RENDER_GIT_COMMIT: 'a'.repeat(40),
    },
  },
);
try {
  let health;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error('Start Command de Render fallo');
    health = await fetch(`http://127.0.0.1:${port}/health`).catch(() => null);
    if (health?.ok) break;
    await setTimeout(100);
  }
  assert(health?.ok, 'No escucha en PORT');
  assert.deepEqual(await health.json(), {
    status: 'ok',
    service: 'turnosmart-backend',
    version: 'a'.repeat(40),
  });
  assert.equal((await fetch(`http://127.0.0.1:${port}/ready`)).status, 503);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/customers`)).status, 401);
  const preflight = await fetch(`http://127.0.0.1:${port}/api/customers`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://turnosmart-demo.vercel.app',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get('access-control-allow-origin'),
    'https://turnosmart-demo.vercel.app',
  );
  assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/i);
  assert.equal(
    (
      await fetch(`http://127.0.0.1:${port}/health`, {
        headers: { Origin: 'https://other.vercel.app' },
      })
    ).status,
    403,
  );
} finally {
  if (child.exitCode === null) {
    const exited = once(child, 'exit');
    process.kill(-child.pid, 'SIGTERM');
    const [code] = await Promise.race([
      exited,
      setTimeout(10000, undefined, { ref: false }).then(() => {
        throw new Error('SIGTERM no terminó en 10s');
      }),
    ]);
    if (productionImage) assert.equal(code, 0, 'Graceful shutdown debe terminar con código 0');
  }
}
console.log(
  'Render local: Node 22/Linux, shared/Prisma, Start Command, PORT, health/ready/auth/CORS aprobados; sin BD remota.',
);
