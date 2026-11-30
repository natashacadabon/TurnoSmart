# Frontend de producción con Docker

Imagen alternativa preparada para self-hosting. No reemplaza ni publica los despliegues
Vercel Preview/Production; Docker Dev y la configuración de Next.js permanecen iguales.
Node 22 bookworm-slim está fijado por digest, con etapas de dependencias/build/runtime,
`npm ci` y el standalone ya habilitado en el proyecto. No requiere Prisma generado.

## Build reproducible

Desde la raíz del monorepo, con Docker Linux y BuildKit:

```powershell
docker build -f infra/frontend/Dockerfile -t turnosmart-frontend:production-check `
  --build-arg NEXT_PUBLIC_USE_AZURE=false `
  --build-arg NEXT_PUBLIC_API_URL_RENDER=https://api.docker.invalid `
  --build-arg NEXT_PUBLIC_API_URL_AZURE=https://azure.docker.invalid `
  --build-arg NEXT_PUBLIC_SUPABASE_URL=https://auth.docker.invalid `
  --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_docker_fixture .
```

Los valores anteriores son fixtures sin conectividad para pruebas, no destinos operativos.
Para un artefacto real usar la configuración pública existente del entorno correspondiente:

| Build arg                       | Uso                                                                    |
| ------------------------------- | ---------------------------------------------------------------------- |
| `NEXT_PUBLIC_USE_AZURE`         | `false` en la entrega vigente                                          |
| `NEXT_PUBLIC_API_URL_RENDER`    | Origen HTTPS del backend del entorno                                   |
| `NEXT_PUBLIC_API_URL_AZURE`     | Origen legacy exigido por el validador existente, aunque esté inactivo |
| `NEXT_PUBLIC_SUPABASE_URL`      | Origen HTTPS de Supabase del mismo entorno                             |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Clave pública anon o publishable; nunca service_role/secret            |

Los argumentos públicos quedan visibles en metadatos/capas y bundles del navegador.
No pasar `DATABASE_URL`, `DIRECT_URL`, tokens Vercel/Resend/Gemini, claves privilegiadas ni
secretos como ARG. No se copian archivos `.env`. El prebuild reutiliza `validatePublicEnv`
y el postbuild verifica el bundle con los scripts existentes, sin imprimir valores.

`NEXT_PUBLIC_*` queda congelado al compilar: cambiar `docker run -e NEXT_PUBLIC_...` no
reconfigura el cliente. Reconstruir por entorno; no promover una imagen Dev como Production.
No hay consultas a APIs de negocio durante el build. Se necesita acceso a npm y a los
Google Fonts ya utilizados por el proyecto. Los manifiestos/lock se copian antes de fuentes
y configuración pública para reutilizar la instalación al cambiar código o URLs.

## Runtime, filesystem y señales

```powershell
docker run --rm --name turnosmart-frontend-check --read-only --cap-drop=ALL `
  --security-opt=no-new-privileges --tmpfs /tmp:rw,noexec,nosuid,size=64m `
  -p 127.0.0.1:3312:3000 turnosmart-frontend:production-check
```

Usuario efectivo `node` (1000:1000), puerto 3000 por defecto y `HOSTNAME=0.0.0.0`.
Se puede cambiar `PORT` al iniciar y mapear ese mismo puerto. El runtime sólo copia standalone,
static y public (también admite un checkout sin carpeta public). No incluye fuentes de la app,
tests, compiladores, npm/npx/yarn/corepack, ejecutables apt/dpkg ni archivos de configuración privados.
Se conserva la metadata Debian para que el escáner identifique los paquetes del sistema.

La única zona de escritura permitida es `/tmp`. `start.mjs` prepara
`/tmp/turnosmart-next-cache`; `.next/cache` apunta allí y el resto de la aplicación sigue readonly.
No montar toda `.next` escribible ni ocultar sus bundles con un volumen vacío. La caché es
efímera y tiene el límite del tmpfs. Actualmente no hay ISR ni `next/image` en la aplicación;
si se incorporan, validar sus escrituras y política de caché antes de habilitarlos. Un futuro
ISR que escriba en `.next/server` o varias réplicas con revalidación requieren diseño adicional.

Node ejecuta el servidor en el mismo PID, sin shell supervisor ni procesos hijos. Enviar
SIGTERM y conceder hasta 30 segundos de drenaje (`docker stop --time 30`). El healthcheck
usa `/login`, sin autenticar ni depender de Supabase/API; no certifica la salud del backend.
Conservar los controles de SHA y readiness del backend existentes antes de publicar.

Next 16.4.5 cierra conexiones y callbacks antes de terminar con código 143 (128 + SIGTERM).
Es su salida nativa por señal; el smoke exige ese resultado y un cierre dentro de 30 segundos,
sin sustituir su handler ni forzar una salida 0.

Si se habilita otro dominio en un futuro hosting Docker, revisar explícitamente CORS del
backend y Site URL/Redirect URLs de Supabase Auth de ese entorno. No se modifican remotos,
permisos ni autenticación en este cambio.

## Smoke test y Trivy

```powershell
$Check = (Resolve-Path infra/frontend/check-runtime.mjs).Path
docker run --rm --network none --read-only --cap-drop=ALL --security-opt=no-new-privileges `
  --tmpfs /tmp:rw,noexec,nosuid,size=64m `
  --mount "type=bind,source=$Check,target=/checks/check-runtime.mjs,readonly" `
  --entrypoint node turnosmart-frontend:production-check /checks/check-runtime.mjs
```

El smoke comprueba Node 22, usuario/grupo, standalone, ausencia de herramientas/secretos,
readonly real, escritura limitada de caché, PORT, login/registro/recuperación/onboarding,
rutas operativas, assets/favicons, 404 privados y SIGTERM. Los códigos HTTP de páginas
protegidas no sustituyen pruebas de autorización: las guardas y APIs existentes permanecen.

CI conserva `Quality Checks` y agrega build/smoke y escaneo Trivy de esta imagen sin publicar
artefactos Docker. Trivy 0.76.2 se fija por digest, recibe sólo un tar de la imagen (sin socket
Docker, credenciales ni código del host). HIGH/CRITICAL corregibles, secretos de cualquier
severidad y errores de escaneo/reporte bloquean. HIGH sin parche es advertencia;
UNKNOWN/LOW/MEDIUM son informativos. CRITICAL sin parche requiere una excepción específica,
vigente y verificada. Ver la [política de seguridad](../security/README.md).
No se usa `ignore-unfixed`, filtros de severidad ni `continue-on-error`.
Todos los hallazgos quedan en reportes sanitizados durante tres días como artefacto `docker-security`; la DB se descarga
del proveedor y no se cachea como artefacto de GitHub.

`build-image.sh` (build + smoke) e `infra/security/trivy-scan.sh` (Trivy + gate) reutilizan
exactamente estos comandos. Los workflows de Vercel los usan solo cuando
el selector efectivo del entorno es `container`: `VERCEL_FRONTEND_RUNTIME_PREVIEW` o
`VERCEL_FRONTEND_RUNTIME_PRODUCTION`, con fallback legacy y luego `native`.
Ver [../vercel/container/README.md](../vercel/container/README.md).

El escáner dispone de un tmpfs de 2 GiB para descargar/descomprimir su base de vulnerabilidades;
no comparte el tmpfs de 64 MiB del frontend. La caché de Trivy reside en disco temporal del runner.

Para repetir localmente el escaneo, exportar con `docker save` y ejecutar el helper
`infra/security/trivy-scan.sh`, como en la guía de seguridad. Trivy no recibe el socket Docker.
El helper inspecciona archivos mediante un contenedor creado sin arrancar para verificar MiniZip.

Rollback futuro: conservar imagen y configuración pública del despliegue anterior compatible,
restaurar ese artefacto y verificar login/assets y backend antes de cambiar tráfico. No se
revierte esquema de datos ni se ejecutan migraciones desde esta imagen. El despliegue y el
rollback remotos quedan fuera de esta validación local.

## Evidencia local histórica — 2026-11-30, política anterior

Validado en Docker Desktop Linux/amd64 con Node 22.23.4 y Next 16.4.5.
Imagen `turnosmart-frontend:production-check`, ID
`sha256:06e773072dfb3198c47049bf0056f2bee480acf73face94d9bf84d1e87279bc8`.
Contenido informado por `docker image inspect`: **112.329.579 bytes (112,3 MB)**;
`docker image ls` informa **459 MB** de uso local Docker Desktop/containerd, que incluye
contenido comprimido y capas extraídas. `/app` ocupa 74 MiB. No confundir esas medidas.

| Validación ejecutada                                                                         | Resultado                                                                                        |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Docker build con npm ci, shared, Next standalone y verificación del bundle                   | Aprobado; TypeScript verificado durante el build                                                 |
| Smoke sin red, root readonly real (EROFS en /home/node), caché, UID/GID 1000, rutas y assets | Aprobado                                                                                         |
| HEALTHCHECK y cierre del proceso principal                                                   | healthy; SIGTERM, salida nativa 143 en 1,08 s, sin OOM                                           |
| Tests Node deploy-config/public-env con Node 22                                              | 64 aprobados                                                                                     |
| E2E platform-admin contra la imagen final                                                    | 5 aprobados; Chromium, 1366/375 px, Auth/API simuladas                                           |
| Prettier y ESLint de archivos afectados; git diff --check                                    | Aprobados                                                                                        |
| Trivy 0.76.2, DB del 2026-11-30, vuln/secret HIGH/CRITICAL                                   | **Falló (exit 1)**: 32 HIGH + 1 CRITICAL en Debian; 0 en Node y 0 secretos dentro de ese alcance |

El primer análisis detectó 41 hallazgos. La actualización de paquetes Debian en la etapa
runtime eliminó ocho detecciones: CVE-2026-109518 (APT), CVE-2025-6020 (PAM),
CVE-2026-124851 (zstd) y CVE-2026-85091 (zlib). También actualizó tzdata. Son parches del
sistema, sin cambios en dependencias npm/lockfile. APT usa `Acquire::Retries=0` durante esa
actualización para evitar la condición del fallo de su propia versión anterior.
Los parches provienen de los repositorios oficiales vigentes al reconstruir: el lockfile
reproduce npm; una reconstrucción futura puede incorporar nuevos parches Debian.

Persisten nueve CVE, con 33 detecciones por paquete, sin `FixedVersion` informado:

| CVE                                            | Detecciones | Familia de paquetes                   |
| ---------------------------------------------- | ----------: | ------------------------------------- |
| CVE-2023-45853                                 |  1 CRITICAL | zlib1g                                |
| CVE-2025-69720                                 |      3 HIGH | ncurses/libtinfo                      |
| CVE-2026-16742                                 |      2 HIGH | libsystemd/libudev                    |
| CVE-2026-41992                                 |      1 HIGH | gzip                                  |
| CVE-2026-53613, CVE-2026-53615, CVE-2026-78410 |     24 HIGH | util-linux y bibliotecas relacionadas |
| CVE-2026-54369                                 |      1 HIGH | libacl                                |
| CVE-2026-9538                                  |      1 HIGH | perl-base                             |

Debian aclara que [CVE-2023-45853](https://security-tracker.debian.org/tracker/CVE-2023-45853)
corresponde a contrib/minizip y que sus binarios zlib de Bookworm no incorporan ese código.
Es evidencia para revisar esa detección; no se agregó una excepción automática ni se alteró
el inventario del sistema para ocultarla. Los otros avisos requieren su propia evaluación;
el hardening reduce exposición, pero no equivale a corregir los paquetes.

**Estado histórico: bloqueado por el gate HIGH/CRITICAL anterior.** No se declara una imagen libre
de vulnerabilidades ni un CI aprobado. Resolver los avisos pendientes o documentar una
evaluación explícita de aplicabilidad antes de integrar/publicar. No se cambió Bookworm por
otra distribución ni se utilizó `ignore-unfixed` para conseguir verde.

Reporte local no versionado: `.local/frontend-security/reports/frontend-trivy.json`, SHA256
`c442f271ec9b8e70c5f858f295e8ee9a610c3e0d752178486cff658e4531c498`.
No se ejecutó CI remoto, publicación de imagen, despliegue, autenticación con proveedores
reales ni escaneo de severidades LOW/MEDIUM. Los contenedores de validación se retiraron.
