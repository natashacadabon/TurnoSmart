#!/usr/bin/env bash
# Build y smoke reutilizables de la imagen de producción del frontend (infra/frontend/Dockerfile).
# Los NEXT_PUBLIC_* llegan por entorno; sólo se pasan sus nombres a --build-arg para no
# exponer valores en la línea de comandos. Nunca exportar secretos antes de invocarlo.
set -euo pipefail

tag="${1:?Uso: build-image.sh <tag>}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Git Bash (Windows) reescribe rutas POSIX como /checks/...; en Linux/CI no aplica.
if command -v cygpath >/dev/null 2>&1; then
  root="$(cygpath -m "$root")"
  export MSYS_NO_PATHCONV=1
fi
for name in NEXT_PUBLIC_API_URL_RENDER NEXT_PUBLIC_API_URL_AZURE NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY; do
  : "${!name:?Falta $name para el build público}"
done
export NEXT_PUBLIC_USE_AZURE="${NEXT_PUBLIC_USE_AZURE:-false}"

# Vercel Container Runtime ejecuta linux/amd64 (plataforma por defecto de VCR).
docker build --platform linux/amd64 --file "$root/infra/frontend/Dockerfile" --tag "$tag" \
  --build-arg NEXT_PUBLIC_USE_AZURE \
  --build-arg NEXT_PUBLIC_API_URL_RENDER \
  --build-arg NEXT_PUBLIC_API_URL_AZURE \
  --build-arg NEXT_PUBLIC_SUPABASE_URL \
  --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY \
  "$root"

# Mismo smoke documentado en infra/frontend/README.md: sin red, root readonly y sin capabilities.
docker run --rm --platform linux/amd64 --network none --read-only --cap-drop=ALL \
  --security-opt=no-new-privileges --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --mount "type=bind,source=$root/infra/frontend/check-runtime.mjs,target=/checks/check-runtime.mjs,readonly" \
  --entrypoint node "$tag" /checks/check-runtime.mjs
