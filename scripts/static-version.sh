#!/usr/bin/env bash
set -euo pipefail

action="$1"
index="$2"
public="$3"
origin="https://${STORAGE_ACCOUNT}.blob.core.windows.net/${STORAGE_CONTAINER}"
blob=(--account-name "$STORAGE_ACCOUNT" --container-name "$STORAGE_CONTAINER" --name version --auth-mode login --only-show-errors)
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT

version=''
if [[ -f "$index" ]]; then
  version="$(sed -nE 's/^[[:space:]]*<meta name="hhc-app-release" content="([A-Za-z0-9_-]{8,100})"[[:space:]]*\/?[>][[:space:]]*$/\1/p' "$index")"
fi

if [[ "$action" == restore && -z "$version" ]]; then
  # A previous release without a marker is served by the SPA fallback at /version.
  exists="$(az storage blob exists "${blob[@]}" --query exists -o tsv)"
  case "$exists" in
    true) az storage blob delete "${blob[@]}" -o none ;;
    false) ;;
    *) exit 1 ;;
  esac
  exit 0
fi
[[ "$action" == publish || "$action" == restore ]] || exit 1
[[ "$version" =~ ^[A-Za-z0-9_-]{8,100}$ ]] || { echo 'Missing or invalid frontend release marker' >&2; exit 1; }
printf '{"version":"%s"}\n' "$version" >"$scratch/expected"
az storage blob upload "${blob[@]}" --file "$scratch/expected" --overwrite true \
  --content-type application/json --content-cache-control 'no-store' -o none

verify() {
  local status
  status="$(curl --fail --silent --show-error --max-time 12 -D "$scratch/headers" \
    -o "$scratch/body" --write-out '%{http_code}' "$1/version")" || return 1
  [[ "$status" == 200 ]] && cmp -s "$scratch/expected" "$scratch/body" &&
    grep -Eiq '^Content-Type:[[:space:]]*application/json([;[:space:]]|$)' "$scratch/headers" &&
    grep -Eiq '^Cache-Control:([^,]*,)*[[:space:]]*no-store([,[:space:]]|$)' "$scratch/headers"
}
for attempt in 1 2 3 4 5; do
  if verify "$origin" && verify "$public"; then exit 0; fi
  if (( attempt < 5 )); then sleep 3; fi
done
echo 'Published version did not converge at the origin and public route' >&2
exit 1
