#!/usr/bin/env bash
set -euo pipefail

: "${STORAGE_ACCOUNT:?}" "${STORAGE_CONTAINER:?}" "${RUNNER_TEMP:?}" "${GITHUB_SHA:?}"
source_dir="${1:?missing booking distribution directory}"
index="$source_dir/index.html"
test -s "$index"
test -d "$source_dir/assets"
test -z "$(find "$source_dir" -type f -name '*.map' -print -quit)"
grep -q '/assets/' "$index"
args=(--account-name "$STORAGE_ACCOUNT" --container-name "$STORAGE_CONTAINER" --auth-mode login --only-show-errors)
# Immutable objects go first; the index is the only pointer changed on rollout/rollback.
az storage blob upload-batch --account-name "$STORAGE_ACCOUNT" --destination "$STORAGE_CONTAINER" --source "$source_dir/assets" --destination-path booking/assets --overwrite true --content-cache-control 'public,max-age=31536000,immutable' --auth-mode login --only-show-errors --output none
previous="$RUNNER_TEMP/previous-booking-index.html"
present="$(az storage blob exists "${args[@]}" --name booking/index.html --query exists -o tsv)"
if [[ "$present" == true ]]; then
  az storage blob download "${args[@]}" --name booking/index.html --file "$previous" --output none
fi
publish() {
  az storage blob upload "${args[@]}" --name booking/index.html --file "$1" --overwrite true --content-cache-control 'no-store' --content-type 'text/html; charset=utf-8' --output none
}
az storage blob upload "${args[@]}" --name "booking/releases/$GITHUB_SHA/index.html" --file "$index" --overwrite true --content-cache-control 'no-store' --content-type 'text/html; charset=utf-8' --output none
publish "$index"
if ! curl --fail --silent --show-error --retry 3 -H 'Cache-Control: no-cache' https://booking.alive.org.tw/ -o "$RUNNER_TEMP/public-booking-index.html" ||
   ! cmp -s "$RUNNER_TEMP/public-booking-index.html" "$index"; then
  if [[ "$present" == true ]]; then
    publish "$previous"
  else
    az storage blob delete "${args[@]}" --name booking/index.html --output none
  fi
  exit 1
fi
