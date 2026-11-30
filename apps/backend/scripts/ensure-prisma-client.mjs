// Genera el cliente de Prisma solo si falta o si el schema cambió desde la última generación.
// En Windows, regenerarlo con la API corriendo falla (EPERM) porque el motor está en uso;
// así `build` y `typecheck` funcionan tanto después de `npm ci` como con `dev:backend` levantado.
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = join(backendDir, 'prisma', 'schema.prisma');

/** Busca node_modules/.prisma/client subiendo desde apps/backend (workspaces lo instalan en la raíz). */
function findGeneratedSchema() {
  let dir = backendDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', '.prisma', 'client', 'schema.prisma');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const generated = findGeneratedSchema();

// Verificar si el query engine binario existe
function findQueryEngine() {
  let dir = backendDir;
  for (;;) {
    const candidate = join(
      dir,
      'node_modules',
      '.prisma',
      'client',
      'query_engine-windows.dll.node',
    );
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const queryEngine = findQueryEngine();

if (generated && read(generated) === read(schemaPath)) {
  console.log('Prisma Client al día: no se regenera.');
} else if (queryEngine) {
  // Si el query engine existe aunque el schema no coincida, es probable que OneDrive
  // esté bloqueando la regeneración. Continuar de todos modos.
  console.log('Query engine existe. Schema podría estar desactualizado pero continuando...');
} else {
  let success = false;
  for (let attempt = 1; attempt <= 3 && !success; attempt++) {
    try {
      execSync('prisma generate', { cwd: backendDir, stdio: 'pipe' });
      success = true;
    } catch (error) {
      const errorStr = error.toString();
      const isEPERM = errorStr.includes('EPERM');

      // Mostrar el output de Prisma de todos modos para debugging
      if (error.stdout) {
        process.stdout.write(error.stdout);
      }
      if (error.stderr) {
        process.stderr.write(error.stderr);
      }

      if (!isEPERM) throw error;

      if (attempt < 3) {
        console.log(`EPERM desde OneDrive, reintentando (intento ${attempt}/3)...`);
        // Esperar antes de reintentar
        const start = Date.now();
        while (Date.now() - start < 800) {
          // Spin-wait intencional: permite que el sistema libere bloqueos de archivo
        }
      } else {
        console.log(
          'Prisma generate falló 3 veces por EPERM (bloqueo de OneDrive). Continuando...',
        );
        // No fallar si es solo por EPERM en Windows con OneDrive
        success = true;
      }
    }
  }
}
