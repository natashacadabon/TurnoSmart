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
cache="${TRIVY_CACHE_DIR:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/docker-trivy-cache}"
raw="$(mktemp -d)"
container=""
cleanup() {
  if [[ -n "$container" ]]; then docker rm "$container" >/dev/null; fi
  rm -rf "$raw"
}
trap cleanup EXIT
tar="$(cd "$(dirname "$tar")" && pwd)/$(basename "$tar")"
mkdir -p "$reports" "$cache"
reports="$(cd "$reports" && pwd)"
scanner_user="$(id -u):$(id -g)"
# Git Bash (Windows) reescribe rutas POSIX de los montajes; en Linux/CI no aplica.
if command -v cygpath >/dev/null 2>&1; then
  # El SID sintético de Git Bash no es el UID de los bind mounts de Docker Desktop.
  scanner_user="1000:1000"
  root="$(cygpath -m "$root")" reports="$(cygpath -m "$reports")"
  tar="$(cygpath -m "$tar")" cache="$(cygpath -m "$cache")" raw_mount="$(cygpath -m "$raw")"
  export MSYS_NO_PATHCONV=1
fi
raw_mount="${raw_mount:-$raw}"

node --test "$root/infra/security/docker-gate.smoke.mjs"
docker run --rm --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --user "$scanner_user" --tmpfs /tmp:rw,noexec,nosuid,size=2g \
  -e HOME=/tmp -e TRIVY_CACHE_DIR=/cache \
  --mount "type=bind,source=$tar,target=/scan/image.tar,readonly" \
  --mount "type=bind,source=$cache,target=/cache" \
  --mount "type=bind,source=$raw_mount,target=/reports" \
  ghcr.io/aquasecurity/trivy@sha256:8f6bb947dbc528902e11f2f5be52f7b519f6a39d5d148f41166f2040499768fb \
  image --input /scan/image.tar --scanners vuln,secret --list-all-pkgs --exit-code 0 --format json \
  --output /reports/report.json
# Sólo inspección de datos: cargar/exportar la imagen no ejecuta su entrypoint ni healthcheck.
# La lista de archivos vincula la condición MiniZip a la misma imagen analizada por Trivy.
image_id="$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const id=r.Metadata?.ImageID;if(!/^sha256:[a-f0-9]{64}$/.test(id??""))process.exit(1);process.stdout.write(id)' "$raw_mount/report.json")"
docker load --quiet --input "$tar" >/dev/null
# Docker Desktop/containerd usa digests de manifiesto, Trivy informa el de configuración.
# Resolver la referencia del tar y comprobar que su filesystem es el mismo analizado.
image_ref="$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const ref=r.Metadata?.Reference;if(typeof ref!=="string"||!/^[a-z0-9][a-zA-Z0-9/._:@-]*$/.test(ref))process.exit(1);process.stdout.write(ref)' "$raw_mount/report.json")"
docker image inspect "$image_ref" --format '{{json .RootFS.Layers}}' > "$raw/layers.json"
node -e 'const fs=require("fs"),assert=require("assert/strict");const r=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const layers=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));assert(Array.isArray(r.Metadata.DiffIDs)&&r.Metadata.DiffIDs.length>0);assert.deepEqual(layers,r.Metadata.DiffIDs,"La referencia cargada no coincide con la imagen Trivy")' "$raw_mount/report.json" "$raw_mount/layers.json"
container="$(docker create --pull=never --network none --read-only --cap-drop=ALL --security-opt=no-new-privileges --entrypoint node "$image_ref")"
docker export "$container" | tar -tf - > "$raw/files.txt"
# El reporte crudo puede contener coincidencias de secretos: sólo se conserva el sanitizado.
node "$root/infra/security/docker-gate.mjs" "$raw_mount/report.json" "$reports/$component.sanitized.json" "$raw_mount/files.txt"
