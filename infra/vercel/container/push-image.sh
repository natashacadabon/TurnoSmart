#!/usr/bin/env bash
# Publica en Vercel Container Registry la imagen ya verificada y genera el contexto de deploy.
# Se ejecuta sólo con scripts de la rama confiable; el tar se trata como datos (no se ejecuta).
# Entradas: VERCEL_TOKEN, VERCEL_ORG_ID, VERCEL_PROJECT_ID, VERCEL_VCR_IMAGE, VERCEL_CLI_VERSION,
# IMAGE_ID (sha256 esperado) e IMAGE_TAG (SHA de la revisión). Salidas: ref y stage.
set -euo pipefail

tar="${1:?Uso: push-image.sh <imagen.tar> <directorio-stage>}"
stage="${2:?Falta el directorio de stage}"
: "${VERCEL_TOKEN:?Configurar VERCEL_TOKEN}" "${VERCEL_ORG_ID:?Configurar VERCEL_ORG_ID}" \
  "${VERCEL_PROJECT_ID:?Configurar VERCEL_PROJECT_ID}" "${VERCEL_CLI_VERSION:?Falta VERCEL_CLI_VERSION}"
[[ "${IMAGE_ID:-}" =~ ^sha256:[a-f0-9]{64}$ ]] || { echo "IMAGE_ID inválido" >&2; exit 1; }
[[ "${IMAGE_TAG:-}" =~ ^[a-f0-9]{40}$ ]] || { echo "IMAGE_TAG debe ser un SHA completo" >&2; exit 1; }
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
repository="$(node "$root/infra/vercel/container/container.mjs" repository)"

docker load --quiet --input "$tar" >/dev/null
# El artefacto debe ser exactamente la imagen construida (ID = digest de su configuración).
platform="$(docker image inspect "$IMAGE_ID" --format '{{.Os}}/{{.Architecture}}')" \
  || { echo "El artefacto no contiene la imagen verificada" >&2; exit 1; }
[[ "$platform" == linux/amd64 ]] || { echo "La imagen debe ser linux/amd64" >&2; exit 1; }
docker tag "$IMAGE_ID" "$repository:$IMAGE_TAG"

trap 'docker logout vcr.vercel.com >/dev/null 2>&1 || true' EXIT
# Token OIDC de registro de corta duración emitido por la CLI con el mismo VERCEL_TOKEN.
npx --yes "vercel@$VERCEL_CLI_VERSION" vcr login docker --project "$VERCEL_PROJECT_ID" \
  --scope "$VERCEL_ORG_ID" --token="$VERCEL_TOKEN" >/dev/null
docker push --quiet "$repository:$IMAGE_TAG" >/dev/null
ref="$(node "$root/infra/vercel/container/container.mjs" digest-ref \
  "$(docker image inspect "$repository:$IMAGE_TAG" --format '{{json .RepoDigests}}')")"
node "$root/infra/vercel/container/container.mjs" stage "$ref" "$stage" >/dev/null
echo "ref=$ref" >> "$GITHUB_OUTPUT"
echo "stage=$(cd "$stage" && pwd)" >> "$GITHUB_OUTPUT"
