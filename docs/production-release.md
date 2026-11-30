# Cierre P0 de Production: un único SHA candidato

Este procedimiento está preparado, **no ejecutado**. No autoriza por sí mismo
merges, backups cloud, migraciones ni despliegues. Ejecutar en una ventana
autorizada, sin cambios de Main, de configuración ni otros operadores publicando.

**Actualización de documentación del 29/11/2026:** la integración #60 ya está en
Main `43be346` y Dev está en `cd26f71`; ambos incorporan las 16 migraciones y los
controles descritos. No repetir ese merge por seguir los ejemplos: los comandos
de integración son una plantilla para el próximo candidato aprobado. No se ha
comprobado aquí que Production haya migrado/publicado esos commits. Los SHA del
diagnóstico siguiente son el corte histórico del fallo, no las puntas actuales.
Azure está fuera del alcance operativo por costos; sólo se usa Vercel/Render/Supabase.

## Diagnóstico histórico del fallo y alcance

- Main: `a5b18ee08ba02d360b428402835c5760821622b7`.
- Dev: `50f3ac97df76973a59d6885f8c46a758ce68c52e`.
- Render Production: `8c192b7824c0be9d2dd46ab08f1e70da3b3148b3`, confirmado
  tanto por `/health` como por Settings/Events del servicio existente
  `srv-dc45dsuc6qcc73ci89lg`.
- El [run 46325073618](https://github.com/natashacadabon/TurnoSmart/actions/runs/46325073618)
  construyó y subió Main, pero falló en **Verify Production backend before
  promotion**. No llegó a ejecutar Promote Production. El backend candidato no
  estaba publicado; no es un fallo de autenticación ni de build en ese run.
- Render Production sigue Main, sin filtros de build y con **After CI Checks
  Pass**. No hay un job que publique el backend y espere su SHA antes del frontend.
  GitHub y Render mantienen ciclos independientes. La documentación previa que
  recomendaba Off no equivale a que esa configuración se haya aplicado.
- Render espera **todos** los checks; un frontend fallido puede impedir el
  autodeploy que ese mismo frontend necesita. Es un riesgo de dependencia circular
  de la configuración observada, no una causa histórica atribuida a un evento
  concreto que Render no mostró. [Contrato oficial](https://render.com/docs/deploys#integrating-with-ci).

El parche agrega un gate backend antes de build/upload, conserva el gate final,
revalida último CI por push y referencia vigente después de esperar la cola y
antes de promover, y conserva un único POST de promoción. La cola frontend
`vercel-production` no cancela ejecuciones y usa `queue: max`; el camino legacy de
checkpoint sigue separado pero no se usa en la entrega. `actions: read` se usa sólo para consultar CI.

**Límite:** esa cola no bloquea Render ni el workflow de migraciones, cuya cola
`database-migrate-production` sigue independiente. No existe una transacción
distribuida ni se añadió un coordinador. La ventana exclusiva es obligatoria.

## 1. Preparación de la integración de un candidato

La simulación de Main + Dev con `git merge-tree --write-tree origin/main origin/dev`
terminó sin conflictos, pero Main no es ancestro de Dev: las ramas tienen commits
propios y se debe preservar ambos historiales con merge commit. La comparación contiene tres
migraciones adicionales y 78 archivos en aquel corte. La PR #60 posterior integró
82 archivos, incluidos el parche y este runbook. Tenerlos en Main no acredita su publicación.
Repetir la simulación si cambian las ramas o después de integrar este parche a Dev.

**Antes del merge**, el responsable debe poner **Auto-Deploy Off sólo en Render
Production** y comprobar que no hay deploys en curso/cola. Evita publicar código
con migraciones aún pendientes y rompe la dependencia de todos los checks. No
cambiar Dev, Blueprint, secretos ni activar hooks. No se cambió remotamente.

Tras aprobar la PR de este parche hacia Dev, preparar la integración con GitHub
CLI autenticada (comandos siguientes sólo para ejecución autorizada). No usar
squash/rebase entre ramas permanentes ni borrar Dev:

```powershell
$ErrorActionPreference = 'Stop'
$Repo = 'natashacadabon/TurnoSmart'
git fetch origin dev main
if ($LASTEXITCODE -ne 0) { throw 'Falló fetch.' }
git merge-tree --write-tree origin/main origin/dev
if ($LASTEXITCODE -ne 0) { throw 'Resolver conflictos antes de integrar.' }
$DevSha = (git rev-parse origin/dev).Trim()
gh pr create --repo $Repo --base main --head dev `
  --title 'release: integrar el candidato final de Dev en Main' `
  --body 'Integración mediante merge commit. Mantener Render Production en Off; publicar sólo después de backup y migraciones verificadas del SHA resultante.'
if ($LASTEXITCODE -ne 0) { throw 'No se confirmó la creación de la PR.' }
$IntegrationPr = Read-Host 'Número de la PR dev a main revisada y aprobada'
gh pr checks $IntegrationPr --repo $Repo --watch
if ($LASTEXITCODE -ne 0) { throw 'Checks de integración no aprobados.' }
# Sólo después de revisión humana y autorización de la ventana:
gh pr merge $IntegrationPr --repo $Repo --merge --match-head-commit $DevSha
if ($LASTEXITCODE -ne 0) { throw 'No se confirmó el merge.' }
$CandidateSha = (gh pr view $IntegrationPr --repo $Repo --json mergeCommit --jq '.mergeCommit.oid').Trim()
if ($LASTEXITCODE -ne 0 -or $CandidateSha -notmatch '^[a-f0-9]{40}$') { throw 'Falta el SHA del merge real.' }
```

El candidato es el **nuevo merge commit**, nunca el SHA anterior de Dev, el padre
Main ni el SHA sintético del CI de la PR. Conservar `$CandidateSha` en esta sesión.
Comprobar Main y CI por push antes de cualquier escritura:

```powershell
function Assert-Candidate {
  $current = (gh api "repos/$Repo/git/ref/heads/main" --jq '.object.sha').Trim()
  if ($LASTEXITCODE -ne 0 -or $current -cne $CandidateSha) { throw 'Main cambió: detener la ventana.' }
}
Assert-Candidate
$CiRuns = gh api "repos/$Repo/actions/workflows/ci.yml/runs?head_sha=$CandidateSha&event=push&per_page=100" | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'No se pudo consultar CI.' }
$CiRun = $CiRuns.workflow_runs | Sort-Object run_number,run_attempt -Descending | Select-Object -First 1
if (-not $CiRun) { throw 'Esperar el CI por push del merge candidato.' }
gh run watch $CiRun.id --repo $Repo --exit-status
if ($LASTEXITCODE -ne 0) { throw 'CI candidato no aprobado.' }
Assert-Candidate
git fetch origin main
if ($LASTEXITCODE -ne 0) { throw 'Falló fetch de Main.' }
if (git status --porcelain) { throw 'Usar un checkout limpio para operar.' }
git switch --detach $CandidateSha
if ($LASTEXITCODE -ne 0) { throw 'No se seleccionó el candidato.' }
```

Los workflows vuelven a validar CI/ref al ejecutarse. Si se relanza CI o cambia
Main durante la ventana, detenerse y volver a comprobar el candidato. No saltar
los gates por existir una ejecución anterior verde.

## 2. Backup cifrado previo

Requiere Node 22.x, PowerShell 7.4+, `pg_dump` y `psql` nativos de la misma versión
mayor que PostgreSQL Production. Verificar proyecto **Supabase Production**
`rujwxzsyrqibefuhdgjd`, base `postgres`, conexión directa o session IPv4 5432.
La etiqueta `production` del backup no autentica la identidad del proyecto.
No usar transaction pooler 6543. El backup exige `sslmode=verify-full` y una CA
confiable para libpq; configurar `PGSSLROOTCERT` sólo si corresponde. No rebajar TLS.

```powershell
Assert-Candidate
$KeyFile = Join-Path $env:LOCALAPPDATA 'TurnoSmart/backup-keys/production.backup-key'
$BackupDirectory = Join-Path $env:LOCALAPPDATA 'TurnoSmart/backups/production'
if (-not (Test-Path -LiteralPath $KeyFile)) {
  ./scripts/backup-db.ps1 -GenerateKey -KeyFile $KeyFile
  if ($LASTEXITCODE -ne 0) { throw 'No se creó la clave privada.' }
}
$Before = Invoke-RestMethod 'https://turnosmart-backend-prod.onrender.com/health' -TimeoutSec 90
$Secret = Read-Host 'DIRECT_URL de Supabase Production con sslmode=verify-full' -AsSecureString
$env:DIRECT_URL = [Net.NetworkCredential]::new('', $Secret).Password
try {
  $Backup = ./scripts/backup-db.ps1 -SourceEnvironment production `
    -ExpectedDatabase postgres -ConnectionMode session -KeyFile $KeyFile `
    -OutputDirectory $BackupDirectory | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0 -or -not $Backup.backupFile) { throw 'Backup no confirmado: no migrar.' }
} finally {
  Remove-Item Env:DIRECT_URL -ErrorAction SilentlyContinue
  $Secret = $null
}
```

Usar `-ConnectionMode direct` únicamente si la conexión elegida es directa. El
script verifica artefacto cifrado, metadata, checksum y salida de herramientas.
Custodiar clave y copia de los tres archivos por separado. Registrar `$Before.version`
como release realmente desplegada: el SHA del índice identifica el checkout de la
herramienta, no la versión del backend origen. Si no puede hacerse backup íntegro,
no continuar. No registrar conexiones ni datos en PRs o logs.

## 3. Migraciones del candidato (sólo workflow existente)

Antes de #60, Main contenía 13 migraciones y Dev 16. Actualmente ambas ramas
incorporan 16; las tres que incorporó esa integración son:

- `20261126000300_close_data_api_access`
- `20261127000100_unique_platform_admin_email`
- `20261128000100_appointment_operation_idempotency`

Dev ya registró 16 aplicadas y verificadas en el
[run 46197963138](https://github.com/natashacadabon/TurnoSmart/actions/runs/46197963138).
El estado de Production se debe **consultar**, no deducir del conteo del repo.
No editar históricos ni ejecutar reset/resolve/db push.

```powershell
Assert-Candidate
gh workflow run database-migrate.yml --repo $Repo --ref main -f environment=production -f operation=status
if ($LASTEXITCODE -ne 0) { throw 'No se confirmó el dispatch status.' }
gh run list --repo $Repo --workflow database-migrate.yml --commit $CandidateSha --event workflow_dispatch --limit 5
```

Copiar el ID de **esa** ejecución, esperar `gh run watch <ID> --repo $Repo --exit-status`
y revisar Summary: entorno Production, SHA candidato, fase y migraciones pendientes.
Pendientes válidas no son error; divergencia, fallidas, TLS o conexión sí bloquean.
Sólo si el backup está confirmado y el status muestra pendientes esperadas:

```powershell
Assert-Candidate
gh workflow run database-migrate.yml --repo $Repo --ref main -f environment=production -f operation=deploy
if ($LASTEXITCODE -ne 0) { throw 'No se confirmó el dispatch deploy.' }
gh run list --repo $Repo --workflow database-migrate.yml --commit $CandidateSha --event workflow_dispatch --limit 5
```

Esperar el ID correcto y exigir **status final actualizado**, no sólo POST aceptado.
El workflow usa `database-production`, TLS, aislamiento de proyecto, CI, cola y
validación de referencia existentes. No poner DSN en GitHub Repository Variables
ni copiar los secretos Dev. No integra migraciones al arranque de Render.

## 4. Publicar primero Render, después Vercel

La imagen Docker del backend se prepara con `infra/render/Dockerfile`; ver la
[configuración y rollback](../infra/render/README.md#production-con-docker-configuración-preparada-no-aplicada-remotamente).
No está aplicada remotamente por este cambio. El primer cambio de runtime inicia
un deploy: hacerlo sólo después de los pasos anteriores, con Auto-Deploy Off y
`main` todavía en el SHA candidato aprobado. Conservar el deploy nativo anterior.
La CI debe incluir el build/smoke Docker aprobado antes de esta transición; el
workflow de migraciones permanece separado y no se ejecuta desde la imagen.

Con backup, migraciones y CI aprobados, en el servicio existente
[Render Production](https://dashboard.render.com/web/srv-dc45dsuc6qcc73ci89lg/settings):
**Manual Deploy → Deploy a specific commit → `$CandidateSha` completo**. Mantener
Auto-Deploy Off, esperar el deploy Live y no usar Restart/Deploy latest commit.
No requiere token Render nuevo ni otro servicio. No cambiar `RENDER_GIT_COMMIT`,
`RELEASE_SHA` o `GITHUB_SHA` para maquillar la versión.

Validar con el mismo verificador del workflow, sin POST:

```powershell
Assert-Candidate
foreach ($Name in @('EXPECTED_DEV_API','EXPECTED_DEV_SUPABASE','EXPECTED_PRODUCTION_API','EXPECTED_PRODUCTION_SUPABASE')) {
  $Value = gh api "repos/$Repo/actions/variables/$Name" --jq '.value'
  if ($LASTEXITCODE -ne 0 -or -not $Value) { throw "Falta variable pública $Name" }
  [Environment]::SetEnvironmentVariable($Name, $Value.Trim(), 'Process')
}
$env:DEPLOY_TARGET = 'production'
$env:GITHUB_SHA = $CandidateSha
node apps/frontend/scripts/deploy-config.mjs backend
if ($LASTEXITCODE -ne 0) { throw 'Render no está listo en el SHA candidato: no publicar frontend.' }
```

Esto exige `/health` HTTP 200, identidad correcta y SHA completo idéntico,
`/ready` HTTP 200 listo, orígenes separados y ausencia de redirects.

```powershell
Assert-Candidate
# Confirmar elegibilidad personal/no comercial Hobby antes de este dispatch.
gh workflow run frontend-deploy.yml --repo $Repo --ref main `
  -f target=render -f frontend_target=vercel -F hobby_eligible=true
if ($LASTEXITCODE -ne 0) { throw 'No se confirmó el dispatch frontend.' }
gh run list --repo $Repo --workflow frontend-deploy.yml --commit $CandidateSha --event workflow_dispatch --limit 5
```

Esperar el run correcto y exigir todos los gates, incluida promoción y dominios.
Usa `vercel-production`, `VERCEL_PRODUCTION_BRANCH=main` a nivel repositorio y
secrets existentes. Conservar Vercel Hobby, Dev y Supabase separados. No seleccionar
el checkpoint legacy Azure; sigue en el código pero está fuera de la operación vigente.
No basta upload READY. Ante timeout o aserción **después** del POST, consultar job y
dominios en Vercel antes de reintentar; puede haber publicado aunque falle el run.

Cerrar sólo con URL final del Summary operativa, backend y metadata frontend del
mismo SHA, `/ready` listo y smoke de login sin escribir datos reales. Registrar
SHA, IDs de CI/migración/deploy, backup y resultado. No declarar P0 resuelto mientras
falten estos pasos remotos. Un backend nuevo/esquema actualizado puede impedir
rollback a una versión antigua: usar el runbook de recuperación/corrección hacia
adelante de [operaciones](operations.md#backup), sin revertir SQL histórico.
