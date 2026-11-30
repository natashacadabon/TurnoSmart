# Backend Express/Prisma en Render Free

## Production con Docker (configuración preparada, no aplicada remotamente)

`infra/render/Dockerfile` construye el backend con Node 22 bookworm-slim fijado por digest.
Usa etapas separadas de compilación y dependencias de producción, `npm ci`, cliente Prisma
generado en Linux y usuario `node` (UID/GID 1000). El contexto tiene una allowlist propia:
no incluye frontend, tests, seeds, `.env`, credenciales ni migraciones. La imagen final no
incluye compiladores, hot reload ni herramientas de calidad. No ejecuta migraciones al
construir o arrancar; se conserva el workflow manual de base de datos.

Validación local desde la raíz (sin conexiones remotas):

```powershell
docker build -f infra/render/Dockerfile -t turnosmart-backend:production-check .
$Check = (Resolve-Path infra/render/check-runtime.mjs).Path
docker run --rm --read-only --cap-drop=ALL --security-opt=no-new-privileges --tmpfs /tmp:rw,noexec,nosuid,size=16m --mount "type=bind,source=$Check,target=/checks/check-runtime.mjs,readonly" --entrypoint node turnosmart-backend:production-check /checks/check-runtime.mjs --production-image
docker image inspect turnosmart-backend:production-check --format '{{.Size}} {{.Config.User}}'
```

CI conserva todos los quality gates actuales y agrega sólo build/smoke de esta imagen dentro
de `Quality Checks`. Ambas imágenes pasan además por Trivy y el [gate compartido](../security/README.md):
HIGH/CRITICAL corregibles y secretos de cualquier severidad bloquean; HIGH sin parche advierte;
UNKNOWN/LOW/MEDIUM informan; CRITICAL sin parche requiere excepción específica vigente.
El Dockerfile no repite lint, typecheck ni tests. El smoke verifica usuario,
dependencias ausentes, motor Prisma, shared, PORT, SHA, health, ready fallido sin BD, auth, CORS
y salida limpia con SIGTERM. No monta secretos ni usa bases remotas.

En el servicio **Production existente**, después de CI, backup y migraciones aprobados:

| Campo                | Valor                                                     |
| -------------------- | --------------------------------------------------------- |
| Rama                 | `main` exclusivamente                                     |
| Runtime              | Docker, construido desde el repositorio                   |
| Root Directory       | vacío                                                     |
| Dockerfile Path      | `infra/render/Dockerfile`                                 |
| Docker Build Context | `.` (raíz)                                                |
| Docker Command       | vacío: usar `CMD` directo de Node                         |
| Health Check Path    | `/health`                                                 |
| Pre-Deploy Command   | vacío                                                     |
| Auto-Deploy          | Off durante la ventana; no sustituir los controles CI/SHA |

Conservar variables y secretos actuales en Render. Render puede ofrecerlos como build args,
pero este Dockerfile no declara ni consume ARG de secretos: la imagen no los necesita.
No interpolarlos en RUN ni copiarlos al contexto. Render proporciona `PORT` y `RENDER_GIT_COMMIT` en ejecución;
no fijar SHA falsos. Verificar después `/health` y `/ready` con el SHA candidato exacto antes
de promover Vercel. Docker no cambia CORS, aislamiento Dev/Production ni permisos.

Render permite cambiar runtime desde Settings → Build → Source → Edit; guardar el cambio
inicia un despliegue, por lo que **no hacerlo antes de la ventana autorizada**. Registrar la
configuración anterior y confirmar que `main` sigue en el SHA aprobado. No sincronizar el
Blueprint de Dev ni crear otro servicio para Production. [Runtime de Render](https://render.com/docs/native-runtimes).

Rollback: conservar el deploy nativo anterior y su SHA/configuración. Si el contenedor falla,
no promover frontend; volver al deploy anterior y, si requiere reconstrucción nativa, restaurar
runtime Node, Build `npm run build:render`, Start `npm run start:render`, raíz vacía y SHA
anterior compatible. El rollback de aplicación **no revierte esquema ni datos**: ante una
migración incompatible seguir [el runbook](../../docs/production-release.md) y la estrategia
de recuperación de PostgreSQL en operations. Probar rollback remoto queda pendiente.

Evidencia local del 30/11/2026: Node 22.23.4, usuario efectivo 1000:1000, build y smoke
con filesystem readonly/capabilities eliminadas aprobados. También `/health` y `/ready`
respondieron 200 contra PostgreSQL 16 sintético y PID 1 terminó con código 0 tras SIGTERM.
Imagen local `turnosmart-backend:production-check`: contenido de 127.630.051 bytes
(aprox. 127,6 MB); Docker Desktop informa 537 MB de uso total al guardar contenido comprimido
y descomprimido. [Cómo almacena containerd](https://docs.docker.com/engine/storage/containerd/#disk-space-usage).
La imagen no incluye npm/npx/yarn, Prisma CLI ni TypeScript; se verificaron también
dependencias anidadas. No se ejecutó un escáner CVE de la imagen ni pruebas contra Supabase
remoto/Resend/Gemini. El digest de Node y los paquetes del sistema requieren mantenimiento
periódico; estas pruebas no certifican ausencia de vulnerabilidades. No se publicó la imagen.

## Dev nativo (sin cambios)

Un Web Service nativo Node 22 desde GitHub, con Supabase Cloud existente. Sin
Render Postgres, discos, frontend ni servicios pagos.
`render.yaml` en la raiz documenta el servicio; crear/sincronizar un Blueprint
inicia el primer deploy, por lo que no hacerlo hasta autorizar la ventana.
El servicio Dev existente se llama `TurnoSmart` y publica en
`https://turnosmart.onrender.com`. El manifiesto no referencia el servicio antiguo.
Antes de sincronizar un Blueprint, comprobar su asociación al servicio existente:
el cambio de nombre declarativo no mueve ni elimina servicios remotos.

## Valores exactos en Render

En New → Web Service → Git Provider → GitHub, elegir repo/rama autorizados:

| Campo              | Valor                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------- |
| Language / Runtime | Node                                                                                   |
| Instance Type      | Free                                                                                   |
| Region             | Virginia (verificar disponibilidad en la cuenta; cerca del Supabase East US existente) |
| Root Directory     | **Vacio**, raiz del repo; no apps/backend                                              |
| Branch             | `dev`                                                                                  |
| Build Command      | `npm run build:render`                                                                 |
| Start Command      | `npm run start:render`                                                                 |
| Health Check Path  | `/health`                                                                              |
| Auto-Deploy        | After CI Checks Pass (`autoDeployTrigger: checksPass`)                                 |
| Build Filters      | Included Paths de `render.yaml`                                                        |
| Pre-Deploy Command | Vacio                                                                                  |

En el servicio existente, aplicar los settings manualmente despues de validar
la CI de `dev`. Si se usa Blueprint, revisar el plan de sincronizacion porque
aplicarlo puede iniciar un deploy. Los filtros incluyen backend, shared y
configuracion de build/lock de la raiz. Los cambios solo frontend no disparan
Render. Mantener deshabilitados Service Previews, Preview Environments, deploy
hooks, cron, keep-alive y upgrades. Render observa los checks de GitHub del
commit. Un check fallido bloquea el despliegue de Render. La publicacion de
Vercel Preview corre en ramas feature y no forma parte de ese push. El modo nativo evita tokens de Render
en GitHub. Ver [integracion con CI](https://render.com/docs/deploys#integrating-with-ci)
y [filtros](https://render.com/docs/monorepo-support#setting-build-filters).

Este servicio es Dev compartido. Confirmar que DATABASE_URL, SUPABASE_URL y
SUPABASE_ANON_KEY sean del entorno Dev antes de habilitar Previews en Vercel.
Production usa `turnosmart-backend-prod` en `https://turnosmart-backend-prod.onrender.com`, con rama `main` y Supabase Production separados de Dev. Seguir el [runbook de Production](../../docs/production-release.md): Auto-Deploy Off durante la ventana, backup/migraciones y deploy del SHA exacto antes del frontend. El manifiesto `render.yaml` describe sólo Dev, no el servicio Production.
Para pausar CD, elegir Auto-Deploy Off y desactivar cualquier automatizacion
externa que llame al servicio. Si se revierte un deploy desde Render, revisar
el estado de Auto-Deploy antes de reactivarlo.

Build Command expande exactamente a:

```sh
npm ci --include=dev --workspace=apps/backend --workspace=packages/shared && npm run prisma:generate --workspace=apps/backend && npm run build:shared && npm run build --workspace=apps/backend
```

Start Command expande a `npm run start --workspace=apps/backend`, que ejecuta
`node dist/index.js` desde apps/backend. No usar `npm run build` de raiz: tambien
compila frontend y exige sus variables publicas. No usar `npm install` en startup.

Se instalan desde el lock unico solo los workspaces requeridos, incluyendo las
herramientas de compilacion aun con NODE_ENV=production. Los lifecycle scripts npm
permanecen habilitados; prepare omite Husky en hosting/CI/produccion. En desarrollo
local falla claramente si faltan las devDependencies, conservando los hooks.
No configurar NPM_CONFIG_IGNORE_SCRIPTS. Se genera Prisma **explicitamente en Linux** antes de
compilar. Se conserva el cliente nativo generado y shared/dist en el monorepo.
No usar cliente generado en Windows/musl ni copiar node_modules desde una PC.
No se cambia schema ni binaryTargets. No hay migrate, db push, seed ni SQL en
build/start, preDeployCommand o initialDeployHook.

## Variables de entorno (Render → Environment)

| Variable          | Valor / uso                                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| NODE_VERSION      | `22.23.4` (misma version validada; engines raiz limita a >=22 <23)                                                                |
| NODE_ENV          | `production`                                                                                                                      |
| HUSKY             | `0`                                                                                                                               |
| DATABASE_URL      | URL runtime del Supabase existente, TLS; **secreto**, no copiar a Git ni logs                                                     |
| SUPABASE_URL      | URL HTTPS del mismo proyecto Supabase que usa el frontend                                                                         |
| SUPABASE_ANON_KEY | Clave anon/publishable del mismo proyecto; no service_role                                                                        |
| CORS_ORIGIN       | Origen HTTPS Vercel exacto, p. ej. `https://turnosmart-demo.vercel.app`, sin slash final/ruta/wildcard; varios separados por coma |
| PORT              | **No fijar**: Render lo proporciona (normalmente 10000); Express ya escucha env.PORT en 0.0.0.0                                   |

DATABASE_URL/SUPABASE_URL/SUPABASE_ANON_KEY/CORS_ORIGIN son `sync: false`: se cargan
manualmente al crear el Blueprint, sin valores reales en YAML. En servicios ya
existentes, agregar/cambiar esas variables en Environment; sync:false no las
actualiza durante siguientes sincronizaciones. No pegar .env completos ni imprimir
configuracion. DIRECT_URL no es necesaria para este build/start; se reserva para
migraciones manuales fuera de esta tarea. No configurar NEXT_PUBLIC_* en Render.

Ante un 403 `Origen no permitido` en `OPTIONS /api/me`, comparar el header
`Origin` de Network con `CORS_ORIGIN` del **Web Service que recibe el request**.
Pegar el origen exacto, sin comillas, rutas ni barra final. Si hay otros origenes
permitidos, conservarlos separados por coma. Un valor propio del servicio tiene
prioridad sobre los grupos de entorno. `Save only` guarda el valor para el
proximo deploy; cuando este autorizado, `Save and deploy` aplica el cambio
reutilizando el build actual. Repetir el preflight contra la API y comprobar
204 con `Access-Control-Allow-Origin` igual al origen solicitado.
[Variables de entorno en Render](https://render.com/docs/configure-environment-variables).

### Migraciones y correo

La API verifica el destino antes de crear Prisma. En ambos servicios cargar
`EXPECTED_DEV_SUPABASE` y `EXPECTED_PRODUCTION_SUPABASE` con las URLs oficiales
canonicas de los dos proyectos. Render proporciona `RENDER=true`, la rama y
`RENDER_GIT_COMMIT`: dev selecciona Dev y main selecciona Production. Otra rama,
proyectos iguales, DSN cruzadas o parametros que redirijan la conexion bloquean
el arranque. `/health.version` prioriza el SHA real de Render sobre RELEASE_SHA.
No cambiar estas variables automaticas ni copiar secretos entre servicios.

Fuera de Render, el validador de compatibilidad Cloud exige `DEPLOY_TARGET=preview` o `production`, además de las mismas dos URLs esperadas. Azure queda fuera de la operación vigente por costos; conservar ese contrato no implica usar otro hosting. Docker/loopback sigue funcionando sin configuración cloud.

Antes de publicar una versión que cambie el esquema, aplicar las migraciones desde un entorno con `DIRECT_URL` que apunte a la base del servicio. El Blueprint configura el build y el proceso de la API. El procesador de correo se activa desde Environment con la configuración de [notificaciones](../../docs/operations.md#notificaciones-de-turnos). Para envíos durante la suspensión de Render, el cron necesita el origen HTTPS de este servicio y el secreto compartido en Supabase Vault.

### CORS automático de Preview en Render Dev

Mantener `CORS_ORIGIN` para dominios fijos. Configurar estas variables solo
en **Render Dev**. En Production omitir `CORS_ENVIRONMENT` o usar `production`.

| Variable                    | Valor                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| `CORS_ENVIRONMENT`          | `dev` para habilitar la consulta de Previews.                                                          |
| `CORS_VERCEL_PROJECT_ID`    | ID `prj_…` del proyecto de Vercel.                                                                     |
| `CORS_VERCEL_TEAM_ID`       | ID `team_…` cuando corresponda al scope.                                                               |
| `CORS_VERCEL_TOKEN`         | Credencial de servidor con acceso de lectura a deployments y aliases.                                  |
| `CORS_VERCEL_REPOSITORY_ID` | `1361343811`, ID del repositorio GitHub de TurnoSmart. Si se omite, solo se verifican URLs inmutables. |

Abrir la URL estable del resumen de Actions. Dev consulta el alias exacto y
exige que apunte a un Preview READY del proyecto con metadata
`turnosmartPullRequest=<repo-id>-<numero-de-pr>`. Los aliases sin esa
metadata, los redirects y los deployments Production se rechazan. Los
resultados positivos se guardan 60 segundos y los negativos 15 segundos.
La consulta de alias y deployment comparte un timeout de tres segundos.
Si Vercel falla, los orígenes fijos siguen funcionando. Las URLs inmutables
se verifican por separado contra hasta 100 deployments READY recientes.

Probar `OPTIONS /api/me` con el `Origin` exacto del alias y
`Access-Control-Request-Headers: authorization`. Debe devolver 204 con
`Access-Control-Allow-Origin` igual al alias. Un alias ajeno debe devolver
403 sin ese header. Cerrar la PR no revoca el deployment. Para revocar un
alias, retirarlo en Vercel y esperar el vencimiento de la caché.
[API de aliases](https://vercel.com/docs/rest-api/aliases/get-an-alias).

En Events, comprobar el SHA y la fecha del deploy Live para confirmar que
el cambio de entorno ya se aplico. Si /health responde `version: dev`,
ese valor es el fallback de RELEASE_SHA y no identifica el commit activo.

Preferir el pooler **Session** IPv4 de Supabase (normalmente puerto 5432) si la
conexion directa IPv6 no es accesible desde Render. Usar la URL real del panel del
proyecto, con password URL-encoded y sslmode=require. Si se elige Transaction
pooler (6543), revisar compatibilidad Prisma/pgbouncer y limites antes de cambiar;
no probar credenciales reales en logs ni ejecutar migraciones para comprobarlo.

GEMINI_API_KEY es opcional: omitirla deja explicaciones en 503 AI_UNAVAILABLE,
sin impedir startup. El resto de limites IA conserva defaults existentes.
Las credenciales privilegiadas del backend se configuran solo en Render.

## Validacion local Linux, sin secretos ni BD remota

```powershell
docker build -f infra/render/Dockerfile.check -t turnosmart-render-check .
docker run -d --name turnosmart-render-check -p 127.0.0.1:43129:43129 turnosmart-render-check
Invoke-RestMethod http://127.0.0.1:43129/health
docker rm -f turnosmart-render-check
npm run lint
npm run typecheck
```

Docker usa Node 22 Debian/OpenSSL 3, allowlist sin .env/frontend/tests/migraciones,
los mismos Build/Start Commands y valores ficticios. El smoke carga shared y Prisma
real (P1001 contra localhost cerrado prueba que carga el motor), verifica PORT,
health 200, ready 503 sin BD, auth 401, preflight Vercel 204 y origen ajeno 403.
La prueba del puerto publicado confirma accesibilidad fuera del contenedor.
No valida credenciales/conectividad reales ni reemplaza la validacion de Render.

## Ventana autorizada y limites Free

Antes de demo: confirmar Free/Node/raiz/comandos/variables y Auto-Deploy
After CI Checks Pass. Verificar `https://<servicio>.onrender.com/health` (200) y /ready (200
con Supabase), CORS desde el origen permitido, sin token 401 y login real contra el
backend. /health solo verifica proceso; no prueba BD, auth remota ni aislamiento RLS.
No usar /ready como health check de plataforma para evitar reinicios por BD pausada.

Para rollback, poner Auto-Deploy en Off y volver a un deploy exitoso desde
Events (o seleccionar su SHA mediante Manual Deploy → Deploy a specific commit).
Verificar /health y /ready, revertir o corregir `dev` y restablecer checksPass
cuando CI este verde. Si fallaron corridas o Render no detecto un cambio tras
una pausa, comparar el SHA desplegado con `dev` y recuperar manualmente desde
un SHA validado. El build Linux de Render instala y genera Prisma en su entorno.

Free se suspende tras 15 minutos sin trafico y el primer request puede tardar cerca
de un minuto; hay limites de horas compartidas, memoria, trafico y minutos de build.
Un volumen alto de llamadas a BD/API externas tambien puede causar suspension.
No mantenerlo despierto artificialmente. Ante limites, detener/revisar con el
equipo, sin upgrade automatico. Registrar ventana/uso y eliminar el servicio de demo
al terminar desde su Dashboard; no eliminar Supabase ni datos compartidos.

Referencias: [Node](https://render.com/docs/node-version),
[monorepos](https://render.com/docs/monorepo-support),
[Blueprint](https://render.com/docs/blueprint-spec),
[puerto](https://render.com/docs/web-services#port-binding),
[Free](https://render.com/docs/free),
[Supabase/Prisma](https://supabase.com/docs/guides/database/prisma).
