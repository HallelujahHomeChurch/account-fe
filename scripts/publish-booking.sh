#!/usr/bin/env bash
set -euo pipefail

: "${STORAGE_ACCOUNT:?}" "${STORAGE_CONTAINER:?}" "${RUNNER_TEMP:?}" "${GITHUB_SHA:?}"
source_dir="${1:?missing booking distribution directory}"
index="$source_dir/index.html"
test -s "$index"
test -d "$source_dir/assets"
test -z "$(find "$source_dir" -type f -name '*.map' -print -quit)"
work="$(mktemp -d "$RUNNER_TEMP/booking-release.XXXXXX")"
trap 'rm -rf "$work"' EXIT
python3 "$(dirname "$0")/booking-entry-assets.py" "$index" > "$work/entries"
args=(--account-name "$STORAGE_ACCOUNT" --container-name "$STORAGE_CONTAINER" --auth-mode login --only-show-errors)
immutable() {
  local name="$1" path="$2" cache="$3" mime="$4"
  if az storage blob upload "${args[@]}" --name "$name" --file "$path" --overwrite false --if-none-match '*' --content-cache-control "$cache" --content-type "$mime" --output none; then
    return
  fi
  # A replay or concurrent publisher may already own this name. Only identical bytes may be reused.
  az storage blob download "${args[@]}" --name "$name" --file "$work/existing" --overwrite true --output none
  if ! cmp -s "$path" "$work/existing"; then
    echo "Immutable booking artifact differs: $name" >&2
    return 1
  fi
}
# Reserve the SHA before modifying the public pointer; recover safely after partial uploads.
immutable "booking/releases/$GITHUB_SHA/index.html" "$index" no-store 'text/html; charset=utf-8'
while IFS= read -r -d '' asset; do
  relative="${asset#"$source_dir"/}"
  mime="$(python3 -c 'import mimetypes,sys;print(mimetypes.guess_type(sys.argv[1])[0] or "application/octet-stream")' "$asset")"
  immutable "booking/$relative" "$asset" 'public,max-age=31536000,immutable' "$mime"
done < <(find "$source_dir/assets" -type f -print0)
present="$(az storage blob exists "${args[@]}" --name booking/index.html --query exists -o tsv)"
case "$present" in
  true) az storage blob download "${args[@]}" --name booking/index.html --file "$work/previous" --output none ;;
  false) ;;
  *) exit 1 ;;
esac
publish() {
  az storage blob upload "${args[@]}" --name booking/index.html --file "$1" --overwrite true --content-cache-control 'no-store' --content-type 'text/html; charset=utf-8' --output none
}
check_public() {
  local route="$1" kind="$2" expected="$3" mime
  mime="$(curl --fail --silent --show-error --retry 3 -H 'Cache-Control: no-cache' --write-out '%{content_type}' "https://booking.alive.org.tw$route" -o "$work/response")" || return 1
  case "$kind:${mime%%;*}" in
    html:text/html|js:text/javascript|js:application/javascript|css:text/css|png:image/png) ;;
    *) echo "Unexpected MIME type for booking $route" >&2; return 1 ;;
  esac
  cmp -s "$expected" "$work/response"
}
smoke() {
  local kind route
  check_public / html "$index" || return 1
  while read -r kind route; do
    check_public "$route" "$kind" "$source_dir$route" || return 1
  done < "$work/entries"
}
publish "$index"
if ! smoke; then
  if [[ "$present" == true ]]; then
    publish "$work/previous"
  else
    az storage blob delete "${args[@]}" --name booking/index.html --output none
  fi
  exit 1
fi
