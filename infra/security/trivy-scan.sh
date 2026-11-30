#!/usr/bin/env bash
# Escaneo Trivy + gate HIGH/CRITICAL de una imagen exportada con `docker save`.
# Mismo digest y política que el paso histórico de CI: Trivy recibe sólo el tar readonly,
# sin socket Docker ni credenciales; el gate (docker-gate.mjs) decide y sanitiza el reporte.
set -euo pipefail

tar="${1:?Uso: trivy-scan.sh <imagen.tar> <componente> <directorio-reportes>}"
component="${2:?Falta el componente}"
reports="${3:?Falta el directorio de reportes}"
[[ "$component" =~ ^[a-z0-9-]+$ ]] || { echo "Componente inválido" >&2; exit 1; }
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cache="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/docker-trivy-cache"
raw="$(mktemp -d)"
trap 'rm -rf "$raw"' EXIT
tar="$(cd "$(dirname "$tar")" && pwd)/$(basename "$tar")"
mkdir -p "$reports" "$cache"
reports="$(cd "$reports" && pwd)"
# Git Bash (Windows) reescribe rutas POSIX de los montajes; en Linux/CI no aplica.
if command -v cygpath >/dev/null 2>&1; then
  root="$(cygpath -m "$root")" reports="$(cygpath -m "$reports")"
  tar="$(cygpath -m "$tar")" cache="$(cygpath -m "$cache")" raw_mount="$(cygpath -m "$raw")"
  export MSYS_NO_PATHCONV=1
fi
raw_mount="${raw_mount:-$raw}"

node --test "$root/infra/security/docker-gate.smoke.mjs"
docker run --rm --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --user "$(id -u):$(id -g)" --tmpfs /tmp:rw,noexec,nosuid,size=2g \
  -e HOME=/tmp -e TRIVY_CACHE_DIR=/cache \
  --mount "type=bind,source=$tar,target=/scan/image.tar,readonly" \
  --mount "type=bind,source=$cache,target=/cache" \
  --mount "type=bind,source=$raw_mount,target=/reports" \
  ghcr.io/aquasecurity/trivy@sha256:8f6bb947dbc528902e11f2f5be52f7b519f6a39d5d148f41166f2040499768fb \
  image --input /scan/image.tar --scanners vuln,secret --exit-code 0 --format json \
  --output /reports/report.json
# El reporte crudo puede contener coincidencias de secretos: sólo se conserva el sanitizado.
node "$root/infra/security/docker-gate.mjs" "$raw_mount/report.json" "$reports/$component.sanitized.json"
