#!/usr/bin/env bash
# Run only on an approved isolated host. Keep all executable output private.
set -euo pipefail
if (($# != 2)); then
  echo 'Usage: verify-locker-heic-candidate.sh <clean V3 checkout> <new private output directory>' >&2
  exit 2
fi
v3=$(cd "$1" && pwd -P)
output=$2
test "$(git -C "$v3" rev-parse HEAD)" = 180f9fcea255c1b55d14c816a09bdbf6b084796a
test -z "$(git -C "$v3" status --porcelain --untracked-files=all)"
# Never stage a binary in the product tree or reuse an old output directory.
product=$(cd "$(dirname "$0")/../.." && pwd -P)
output_parent=$(cd "$(dirname "$output")" && pwd -P)
output="$output_parent/$(basename "$output")"
for root in "$product" "$v3"; do
  case "$output/" in "$root/"*) echo 'Choose an output directory outside both checkouts.' >&2; exit 2;; esac
done
umask 077
mkdir -- "$output"
audit="$v3/.github/scripts/heic-audit"
bash "$audit/audit.sh" fetch "$output"
bash "$audit/audit.sh" verify "$output"
for attempt in 1 2; do
  (
    cd "$output/build$attempt"
    printf '%s\n' \
      '04b1780ef7eabd61219dd1f4b158fcca345f1e88c1f23b094e23b438be95c3e2  decoder.mjs' \
      'b1bff24243608b0fc53c0095c376f04091b874fd0ec54b9811f43d62c41e1f13  decoder.wasm' |
      sha256sum --strict -c -
  )
done
echo 'Both rebuilds match the V3 evidence. Binaries remain private; review distribution separately.'
