# Frontend en Vercel Container Runtime (beta)

Alternativa **opcional** al despliegue nativo de Next.js en Vercel. Reutiliza la imagen de
producción `infra/frontend/Dockerfile` (Node 22, multi-stage, usuario `node`, runtime mínimo,
standalone) y los mismos workflows `Frontend preview` y `Frontend deploy`. El runtime se elige
con `VERCEL_FRONTEND_RUNTIME_PREVIEW` para Preview (incluido el checkpoint Azure) y
`VERCEL_FRONTEND_RUNTIME_PRODUCTION` para Production. Cada selector usa primero su variable,
luego `VERCEL_FRONTEND_RUNTIME` por compatibilidad y finalmente `native`. El despliegue
`--prebuilt` se conserva cuando el valor efectivo es `native`.

> **Estado al 2026-11-30: no activar todavía.** La ruta de contenedor está implementada, pero
> queda bloqueada por el gate Trivy de la imagen (ver [Bloqueos actuales](#bloqueos-actuales)).
> El despliegue nativo sigue siendo el predeterminado.

## Documentación consultada

| Página oficial                                                                                                                                     | Actualizada             |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| [Container images / runtime](https://vercel.com/docs/functions/runtimes/container)                                                                 | 2026-07-07              |
| [Vercel Container Registry](https://vercel.com/docs/container-registry)                                                                            | 2026-09-04              |
| [VCR: límites y precios](https://vercel.com/docs/container-registry/limits-and-pricing)                                                            | 2026-09-22              |
| [VCR: GitHub Actions](https://vercel.com/docs/container-registry/github-actions) y [CLI](https://vercel.com/docs/container-registry/cli-reference) | 2026-09-04              |
| [Services](https://vercel.com/docs/services) y [pricing](https://vercel.com/docs/services/pricing)                                                 | 2026-08                 |
| [`vercel deploy`](https://vercel.com/docs/cli/deploy) / [`vercel build`](https://vercel.com/docs/cli/build)                                        | 2026-11-14 / 2026-10-07 |
| [Límites de Functions](https://vercel.com/docs/functions/limitations)                                                                              | 2026-08-24              |
| Schema [`vercel.json`](https://openapi.vercel.sh/vercel.json): `framework` admite `"container"`                                                    | consultado 2026-11-30   |

Además se verificó la CLI fijada en los workflows: `vercel@65.9.0` incluye `vcr login|push|tag|image`
y **no** tiene un flag para desplegar una imagen existente (`deploy --image` no existe).

## Qué dice la documentación y cómo se resolvió

| Tema                               | Documentado                                                                                                         | Decisión en este repo                                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Estado / planes                    | Beta, todos los planes                                                                                              | Selectores independientes Preview/Production, fallback legacy y `native` por defecto                           |
| Detección                          | `Dockerfile`/`Containerfile` en la raíz del proyecto; `Dockerfile.vercel` o framework `container` fuerzan el preset | Se sube un contexto mínimo con `apps/frontend/Dockerfile.vercel` y `vercel.json` (`"framework": "container"`)  |
| Contexto de build / Root Directory | No documentado si el contexto puede salir del Root Directory                                                        | El build real (monorepo, `package-lock.json`, `packages/shared`) ocurre en Actions con el contexto de la raíz  |
| Build args / `NEXT_PUBLIC_*`       | No documentado que las Environment Variables lleguen como `ARG`                                                     | Actions pasa como `--build-arg` solo los `NEXT_PUBLIC_*` ya sanitizados por `prepare`; nunca secretos          |
| `--prebuilt`                       | Solo para Build Output API; no menciona contenedores                                                                | **No se usa** en modo contenedor. Vercel construye un Dockerfile de una línea: `FROM <imagen>@sha256:<digest>` |
| Puerto                             | Puerto 80, o el de la variable `PORT` del proyecto                                                                  | La imagen escucha en `$PORT` (3000) con usuario no root; configurar `PORT=3000` en el proyecto                 |
| Estado / escalado                  | Sin estado; scale-to-zero (5 min Production, 30 s Preview); `SIGTERM` con 30 s de gracia                            | Ya cumplido: sin estado, caché efímera en `/tmp`, Next sale con 143 en ~1 s                                    |
| Plataforma                         | VCR usa `linux/amd64` por defecto                                                                                   | `build-image.sh` fija `--platform linux/amd64` y `push-image.sh` lo verifica                                   |
| BYOC                               | No soportado con imágenes propias                                                                                   | No aplica (Hobby, sin BYOC)                                                                                    |

### Compatibilidad del pipeline

| Operación                            | Contenedor | Nota                                                                                                  |
| ------------------------------------ | ---------- | ----------------------------------------------------------------------------------------------------- |
| `vercel build` + `deploy --prebuilt` | No         | No documentado para contenedores. Se reemplaza por `deploy` del contexto con `FROM …@sha256`          |
| Despliegue por SHA                   | Sí         | Tag VCR = SHA completo; despliegue fijado por **digest**; metadata `turnosmartMergeSha` sin cambios   |
| `--prod --skip-domain` + `promote`   | Sí*        | Operan sobre el deployment, no sobre el runtime. *No hay mención explícita para contenedores: validar |
| Alias Preview (`preview-alias.mjs`)  | Sí*        | Misma API de aliases y mismo proyecto. *Validar en la primera Preview                                 |
| Cleanup de PR                        | Sí         | Misma metadata `turnosmartPullRequest`. Las imágenes VCR **no** se borran automáticamente             |
| Instant Rollback                     | Sí*        | Se mantiene un único proyecto: se puede volver a un deployment nativo anterior. *Validar              |

## Arquitectura del pipeline

Se conserva un único proyecto Vercel, con su Root Directory, ID, aliases y CORS dinámico de Render
Dev. Solo cambia el artefacto que se sube:

1. **`select`** (scripts confiables) resuelve el selector Preview una sola vez por run.
2. **`settings`** sin cambios: `vercel pull` y sanitización a `NEXT_PUBLIC_*`.
3. **`build`** (código de la PR, sin secretos ni environment):
   `infra/frontend/build-image.sh` → `docker build` con build args públicos → smoke
   `check-runtime.mjs` sin red, readonly, sin capabilities → `docker save`.
4. **`deploy`** (scripts confiables, environment `vercel-preview`): el tar se trata como datos.
   `infra/security/trivy-scan.sh` (gate HIGH/CRITICAL existente) → revalidación de revisión →
   `infra/vercel/container/push-image.sh`: `docker load`, verificación del **image ID** y de
   `linux/amd64`, login VCR con el mismo `VERCEL_TOKEN`, push con tag = SHA, digest →
   `container.mjs stage` genera `Dockerfile.vercel` (`FROM …@sha256:…`) → `vercel deploy`.
5. Production (`frontend-deploy.yml`) ejecuta lo mismo en su único job y además conserva
   `published` (compara byte a byte el JavaScript servido con el `.next/static` extraído de la
   imagen), `/health` + `/ready` del backend, recomprobación de rama y `promote`.

Se preservan concurrencia y colas (`vercel-preview-mutation-*`, `vercel-production`), la
deduplicación por alias vigente, `permissions` mínimos (sin `id-token`), checkouts fijados a
`github.sha` y la separación entre el código de la PR y los secretos.

## Bloqueos actuales

Verificados localmente el 2026-11-30 con Docker Desktop Linux/amd64.

1. **Validación de seguridad vigente**: el reporte histórico tenía 33 detecciones HIGH/CRITICAL
   y 15 UNKNOWN; 0 secretos. La [política acordada](../../security/README.md) informa UNKNOWN/LOW/MEDIUM,
   advierte HIGH sin parche y bloquea HIGH/CRITICAL corregibles y secretos de cualquier severidad.
   Un CRITICAL sin parche sólo se admite con una excepción específica vigente y verificable.
   CVE-2023-45853 tiene revisión temporal para zlib de Bookworm si MiniZip está ausente.
   Se conserva Bookworm por digest; el gate se debe ejecutar sobre cada imagen antes de publicar.

Resueltos el 2026-11-30:

- **Smoke `check-runtime.mjs`**: exigía `/register`, `/forgot-password`, `/reset-password` y
  `/auth/callback`. Esas rutas no pertenecen a una rama de invitaciones (no existe ninguna en
  local ni en `origin`): llegaron a `dev` con #57 (identidad y seguridad), después de que esta rama
  se separara de `dev`. Ahora el smoke toma las rutas del manifiesto del build y exige que todas
  respondan 200. Además exige un núcleo común a ambas ramas y el módulo de identidad completo o
  ausente (si está ausente, sus rutas deben dar 404).
- **`docker-gate.smoke.mjs`, test 10**: la mutación `Class = 'lang-pkgs'` eliminaba el único
  resultado `os-pkgs`, así que el gate fallaba antes, en el control de completitud, y no llegaba a
  probar la excepción. El test ahora conserva el análisis del sistema y mueve el CVE a otra clase;
  la verificación de reporte incompleto se mantiene como una aserción aparte.

Además, tres comportamientos dependen de la plataforma y no se pueden probar sin desplegar:

- que el build de Vercel pueda resolver `FROM vcr.vercel.com/<equipo>/<proyecto>/frontend@sha256:…`
  del registro del mismo proyecto;
- que un `vercel.json` con `"framework": "container"` en el Root Directory prevalezca sobre el
  preset Next.js configurado;
- que la CDN cachee `/_next/static` servido por el contenedor (Next envía
  `Cache-Control: public, max-age=31536000, immutable`).

Por eso la activación empieza con una Preview de prueba.

## Pasos manuales en Vercel Dashboard

Partir de la configuración nativa ya documentada en [../README.md](../README.md); **no** se
cambia Root Directory ni Framework Preset, para que el despliegue nativo siga disponible.

### Project Settings → General

- Confirmar el proyecto existente (mismo `VERCEL_PROJECT_ID`) y el equipo Hobby (`team_...`).
- Anotar el **Project Name** y el **slug del equipo**: forman la ruta VCR.

### Build and Deployment Settings

| Setting                                     | Valor                                                                    |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| Framework Preset                            | **Next.js** (sin cambios; el contexto de contenedor declara `container`) |
| Root Directory                              | **apps/frontend** (sin cambios; el contexto generado reproduce esa ruta) |
| Include source files outside Root Directory | Activado (lo necesita el modo nativo)                                    |
| Install / Build / Output Command            | Sin overrides en el Dashboard (los define `apps/frontend/vercel.json`)   |
| Node.js Version                             | 22.x (modo nativo; el contenedor trae Node 22 propio)                    |
| Git                                         | Sin repositorio conectado; GitHub Actions es el único publicador         |

### Settings → Functions

- **Fluid Compute: habilitado** (requisito de los contenedores; es el valor por defecto).
- Hobby usa siempre 2 GB / 1 vCPU y 300 s de duración máxima; no hay nada que configurar.

### Activación del Container Runtime

No hay un interruptor de proyecto: cada deployment de contenedor declara el preset en su
`vercel.json`. Lo que sí hay que preparar es el repositorio VCR:

1. Con la CLI autenticada como titular del equipo:

```powershell
npx --yes vercel@65.9.0 vcr create frontend --project <PROJECT_ID> --scope <TEAM_ID>
```

```powershell
npx --yes vercel@65.9.0 vcr inspect frontend --project <PROJECT_ID> --scope <TEAM_ID>
```

2. Copiar la ruta completa sin tag, con el formato `vcr.vercel.com/<team-slug>/<project-name>/frontend`.
   Se usará como `VERCEL_VCR_IMAGE`. Hobby admite hasta 10 repositorios por proyecto.
3. Confirmar que el token de despliegue tiene alcance sobre ese equipo: el login VCR emite con él
   un token de registro de 12 h y el workflow cierra la sesión al terminar.

El pipeline usa `container.mjs login`: solicita `POST /projects/<PROJECT_ID>/token?teamId=<TEAM_ID>`
con `{ "source": "vercel-cli" }`, el mismo endpoint de `vercel@65.9.0 vcr login docker`, y
entrega el token temporal a `docker login` como usuario `oidc` por `--password-stdin`.
Evita la consulta global `/user` que la CLI hace al resolver `--scope` y que puede devolver
`User not found (404)` con tokens restringidos válidos para el proyecto. No requiere nuevos
secretos ni ampliar permisos. Un rechazo del endpoint del proyecto sigue bloqueando el push;
no se imprime su respuesta ni los tokens. La aceptación real en VCR debe verificarse en Actions.

### Variables de entorno (Preview y Production)

Configurar cada scope por separado en **Settings → Environment Variables**:

| Variable                                                    | Preview      | Production          | Tipo  |
| ----------------------------------------------------------- | ------------ | ------------------- | ----- |
| `PORT`                                                      | `3000`       | `3000`              | Plain |
| `NEXT_PUBLIC_USE_AZURE`                                     | `false`      | `false`             | Plain |
| `NEXT_PUBLIC_API_URL_RENDER`, `NEXT_PUBLIC_API_URL_AZURE`   | Orígenes Dev | Orígenes Production | Plain |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase Dev | Supabase Production | Plain |

- `PORT` le indica a Vercel dónde escucha el contenedor. La imagen ya define `PORT=3000` y no
  puede usar el 80 porque corre sin root. Las Functions nativas no usan esta variable.
- Los `NEXT_PUBLIC_*` se leen **solo durante el build en Actions** (`vercel pull` + `prepare`) y
  quedan incorporados al bundle. Cambiarlos requiere un nuevo build; no se reconfiguran en runtime.
- **Nunca** agregar secretos al proyecto (`service_role`, `sb_secret_*`, `DATABASE_URL`, tokens
  Gemini/Resend/Azure). Vercel inyecta las variables del scope en el contenedor en runtime, y
  `ARG` quedaría visible en los metadatos de la imagen.

### Dominios y alias

- Sin cambios: `*.vercel.app` del proyecto, alias estables `turnosmart-dev-<repo>.vercel.app` y
  `turnosmart-pr-<repo>-<pr>.vercel.app` asignados por el workflow tras verificar SHA y proyecto.
- Production se sube con `--prod --skip-domain` y solo se promueve tras `published`, backend y
  rama. Como el proyecto es el mismo, `CORS_ORIGIN` de Render y Site URL/Redirect URLs de Supabase
  **no cambian**.

## Pasos manuales en GitHub

**Settings → Secrets and variables → Actions**:

| Nombre                                                                                              | Tipo                          | Valor                                                                    |
| --------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------ |
| `VERCEL_FRONTEND_RUNTIME_PREVIEW`                                                                   | Variable de repositorio       | `native` o `container`; controla Preview y checkpoint Azure              |
| `VERCEL_FRONTEND_RUNTIME_PRODUCTION`                                                                | Variable de repositorio       | `native` o `container`; controla Production                              |
| `VERCEL_FRONTEND_RUNTIME`                                                                           | Variable de repositorio       | Fallback legacy cuando el selector específico está vacío                 |
| `VERCEL_VCR_IMAGE`                                                                                  | Variable de repositorio       | `vcr.vercel.com/<team-slug>/<project-name>/frontend` (sin tag ni digest) |
| `VERCEL_TOKEN`                                                                                      | Secret de cada environment    | Sin cambios; también autentica el login VCR                              |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `EXPECTED_*`, `VERCEL_CD_ENABLED`, `VERCEL_PRODUCTION_BRANCH` | Variables                     | Sin cambios                                                              |
| `VERCEL_AUTOMATION_BYPASS`                                                                          | Secret de `vercel-production` | Sin cambios (opcional)                                                   |

- No se requiere `id-token: write`, ni una política OIDC de VCR, ni `vercel/vcr-action`.
- Los selectores de runtime, el fallback legacy y `VERCEL_VCR_IMAGE` deben ser **variables de repositorio**, porque
  los leen `select` y `deploy`. Si se definen también en un environment, el valor del
  environment prevalece; no hacerlo.
- Un valor inválido (`Container`, `docker`, con espacios) hace fallar el run en lugar de elegir
  un runtime por omisión.

Para probar contenedores sin cambiar el runtime de Production:

```text
VERCEL_FRONTEND_RUNTIME_PREVIEW=container
VERCEL_FRONTEND_RUNTIME_PRODUCTION=native
```

Un `native` explícito prevalece incluso si el fallback legacy vale `container`.
Si un selector específico está vacío, sigue heredando el legacy: antes de retirarlo,
configurar ambos selectores explícitamente. Si todos están ausentes/vacíos, ambos usan `native`.
Un selector inválido no recurre al legacy. `VERCEL_VCR_IMAGE` y los secretos permanecen iguales.

## Activación y validación

Solo después de resolver los [bloqueos actuales](#bloqueos-actuales):

1. Configurar `PORT`, el repositorio VCR y `VERCEL_VCR_IMAGE` (ver arriba).
2. Definir `VERCEL_FRONTEND_RUNTIME_PREVIEW=container` y mantener
   `VERCEL_FRONTEND_RUNTIME_PRODUCTION=native`; abrir una **PR interna de prueba** con un cambio
   de frontend. Verificar en **Actions → Frontend preview**:
   - `build`: «Build and smoke test container image» aprobado.
   - `deploy`: Trivy aprobado y artefacto `frontend-trivy-preview` sin bloqueos; push con tag igual
     al SHA de la PR; `Preview: publicado` en el resumen.
3. En **Vercel → Deployments**, abrir el deployment: el build log debe mostrar un único `FROM`
   con el digest publicado, preset Container y metadata `turnosmartRuntime=container`.
4. En el alias estable de la PR:
   - `/login` responde 200;
   - `/customers` redirige al login sin sesión;
   - un segundo GET a un `/_next/static/...js` debe mostrar `x-vercel-cache: HIT` (si no, los assets
     consumen invocaciones del contenedor; ver costos);
   - DevTools sin `localhost` ni mixed content;
   - `OPTIONS /api/customers` con el `Origin` del alias → 204.
5. Esperar más de 30 s sin tráfico y medir el arranque en frío (scale-to-zero de Preview).
   Revisar **Logs**: el contenedor no debe reportar `EROFS`/`EACCES`.
6. Hacer un segundo push a la PR: nuevo digest y alias estable sin cambios. Al cerrar la PR,
   **Clean up PR preview** elimina sus deployments.
7. Production: sólo al habilitarla explícitamente con `VERCEL_FRONTEND_RUNTIME_PRODUCTION=container`,
   con `main` actualizado y CI aprobada, ejecutar **Frontend deploy** (`render`,
   `vercel`, Hobby confirmado). Verificar `published`, backend `/health` + `/ready` y `promote`.
   Repetir el punto 4 sobre el dominio de Production.

## Rollback al despliegue nativo

El despliegue nativo no se modificó y comparte proyecto:

1. **Inmediato**: Vercel → Deployments → **Instant Rollback** al Production anterior. Puede ser
   un deployment nativo; Hobby admite volver al inmediatamente anterior.
2. **Pipeline**: fijar `VERCEL_FRONTEND_RUNTIME_PRODUCTION=native` y volver a ejecutar
   **Frontend deploy** desde `main`. El build `--prebuilt` nativo no depende de VCR ni de `PORT`.
   Para Preview, fijar `VERCEL_FRONTEND_RUNTIME_PREVIEW=native`. No basta con borrar el selector
   si `VERCEL_FRONTEND_RUNTIME=container` todavía está configurada.
3. **Pausa**: `VERCEL_CD_ENABLED=false` y cancelar los runs en curso, como en el procedimiento nativo.
4. Opcional: eliminar `PORT` del proyecto y las imágenes VCR sin uso:

```powershell
npx --yes vercel@65.9.0 vcr image ls frontend --project <PROJECT_ID> --scope <TEAM_ID>
```

```powershell
npx --yes vercel@65.9.0 vcr image delete frontend <IMAGE_ID> --project <PROJECT_ID> --scope <TEAM_ID>
```

## Disponibilidad, costos y limitaciones

- **Beta**: el comportamiento puede cambiar sin aviso. Mantener el modo nativo como predeterminado
  para la entrega académica.
- **Hobby**: 2 GB / 1 vCPU fijos, 300 s por request, una región, uso personal no comercial.
  El cómputo se factura como Functions (Active CPU, memoria provisionada e invocaciones) dentro de
  las cuotas Hobby. La página de Services indica 1.000.000 de requests incluidos en Hobby; no
  aclara si aplica a un deployment de contenedor único sin `services`.
- **VCR**: almacenamiento a USD 0,10 por GB. No está documentado si Hobby lo incluye: revisar
  **Usage** tras la primera imagen (112 MB sin comprimir; el tamaño comprimido por revisión no se
  midió y las capas base se comparten).
  Límites: 2 GB por capa comprimida, 15 GB por imagen y 10 repositorios por proyecto en Hobby.
- **Sin CDN estática garantizada**: a diferencia del modo nativo, `/_next/static` y `public/` los
  sirve el contenedor. Si la CDN no los cachea, cada asset consume una invocación.
- **Cold start**: scale-to-zero tras 5 min en Production y 30 s en Preview. Arranca Next standalone
  y no hay bytecode caching de Functions nativas.
- **Logs** por instancia, no por request; `HEALTHCHECK` de Docker no está documentado como usado
  por Vercel.
- **Sin estado**: ISR, `next/image` o escrituras fuera de `/tmp` requerirían diseño adicional, igual
  que en el hosting Docker.
- **Imágenes VCR**: el cleanup de PR solo borra deployments; las imágenes etiquetadas por SHA se
  acumulan hasta borrarlas manualmente.

## Pruebas locales ejecutadas (2026-11-30)

| Prueba                                                                         | Resultado                                                                        |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `npm run test:config --workspace=apps/frontend` (incluye `container.test.mjs`) | 66 aprobadas                                                                     |
| `build-image.sh` con fixtures `.invalid`                                       | Build y `verify:public-build` aprobados; imagen `linux/amd64`, usuario `node`    |
| Smoke `check-runtime.mjs` versionado (rutas del manifiesto)                    | Aprobado: Node 22, UID/GID 1000, readonly, caché, PORT, rutas, assets, SIGTERM   |
| `CMD` real con `PORT=3000`, `--read-only`, `--cap-drop=ALL`                    | `/login` 200; static `immutable`; `docker stop` en 1 s, exit 143, sin OOM        |
| `docker-gate.smoke.mjs`                                                        | 11/11 aprobadas; la mutación «ignorar `Class`» en el gate hace fallar el test 10 |
| `trivy-scan.sh` (Trivy 0.76.2 + gate)                                          | **Bloqueado**: 1 CRITICAL, 32 HIGH, 15 UNKNOWN; 0 secretos                       |
| `container.mjs stage` / validaciones de `push-image.sh` sin red                | Contexto con un único `FROM …@sha256`; rechaza token, ID o repositorio inválidos |

No se ejecutaron `vcr login`, push, deploy, promote, alias ni cambios en Vercel/GitHub.
