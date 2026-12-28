#!/usr/bin/env bash
# Run on an approved disposable Linux host with the pinned toolchain.
set -euo pipefail
if (($# != 2)); then
  echo 'Usage: verify-locker-heic-relink.sh <clean V3 checkout> <new private output directory>' >&2
  exit 2
fi
umask 077
scripts=$(cd "$(dirname "$0")" && pwd -P)
v3=$(cd "$1" && pwd -P)
root=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
product=$(cd "$scripts/../.." && pwd -P)
for checkout in "$product" "$v3"; do
  case "$root/" in "$checkout/"*) echo 'Use a private output directory outside both checkouts.' >&2; exit 2;; esac
done
mkdir -- "$root"
bash "$scripts/verify-locker-heic-candidate.sh" "$v3" "$root/baseline"
mkdir -p "$root/relink-input" "$root/relink-output" "$root/relink-script" "$root/corresponding"
audit="$v3/.github/scripts/heic-audit"
cp "$root/baseline/"{converter,libheif,libde265}.tar "$root/corresponding/"
cp -R "$audit" "$root/corresponding/v3-build"
cp "$scripts/"verify-locker-heic-{candidate,relink}.sh "$root/corresponding/"
cp "$scripts/../../react-preview/service/"{heic-private,heic-private-worker,heic-v3-loader,heic-header,photo-upload,jpeg-source}.mjs "$root/corresponding/"
cp "$root/baseline/evidence/"{sources,toolchain,input-sha256,rebuild}.txt "$root/corresponding/"
tar -xOf "$root/corresponding/converter.tar" LICENSE > "$root/corresponding/MIT-converter.txt"
for lib in libheif libde265; do
  tar -xOf "$root/corresponding/$lib.tar" COPYING > "$root/corresponding/$lib-COPYING.txt"
done
cp "$scripts/../../docs/operations/HEIC-WASM-DELIVERY.md" "$root/corresponding/REVIEW.md"
cp "$root/baseline/"{converter,libheif}.tar "$root/relink-input/"
mkdir "$root/relink-source"
tar -xf "$root/baseline/libde265.tar" -C "$root/relink-source"
python3 - "$root" <<'PY'
from pathlib import Path
import sys
root=Path(sys.argv[1])
p=root/'relink-source/libde265/de265.cc'
source=p.read_text()
old='return (LIBDE265_VERSION);'
assert source.count(old)==1
p.write_text(source.replace(old,'return (LIBDE265_VERSION "-relink-proof");',1))
build=(root/'corresponding/v3-build/build.sh').read_text()
old='_heic_result_free'
assert build.count(old)==1
(root/'relink-script/build.sh').write_text(build.replace(old,old+',_de265_get_version',1))
PY
tar -cf "$root/relink-input/libde265.tar" -C "$root/relink-source" .
image=$(cat "$audit/emscripten-image.txt")
docker run --rm --pull=never --network=none --platform linux/amd64 \
  --cap-drop=ALL --security-opt=no-new-privileges --user "$(id -u):$(id -g)" \
  -e HOME=/output -e EM_CACHE=/output/cache -e SOURCE_DATE_EPOCH=0 \
  -v "$root/relink-input:/inputs:ro" -v "$root/relink-script:/audit:ro" \
  -v "$root/relink-output:/output" --entrypoint /bin/bash "$image" /audit/build.sh > "$root/relink-build.log" 2>&1
test "$(sha256sum "$root/relink-output/decoder.wasm" | cut -d' ' -f1)" != b1bff24243608b0fc53c0095c376f04091b874fd0ec54b9811f43d62c41e1f13
node "$audit/memory.mjs" "$root/relink-output/decoder.wasm"
sudo unshare --net -- runuser -u "$(id -un)" -- timeout -k 2 12 "$(command -v node)" \
  "$audit/decode.mjs" "$root/relink-output" "$root/baseline/xr.heic"
sudo unshare --net -- runuser -u "$(id -un)" -- timeout -k 2 12 "$(command -v node)" \
  --input-type=module - "$root/relink-output" <<'JS'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const root=process.argv[2];
const {default:init}=await import(pathToFileURL(root+'/decoder.mjs'));
const binary=await WebAssembly.compile(readFileSync(root+'/decoder.wasm'));
const module=await init({instantiateWasm(imports,receive){
  const instance=new WebAssembly.Instance(binary,imports);
  receive(instance,binary);
  return instance.exports;
}});
const pos=module._de265_get_version();
assert(pos>0&&pos+18<=module.HEAPU8.length);
assert.equal(Buffer.from(module.HEAPU8.subarray(pos,pos+18)).toString(),'1.1.3-relink-proof');
console.log('PASS modified linked libde265 reports 1.1.3-relink-proof');
JS
sha256sum "$root/relink-output/"decoder.{mjs,wasm}
echo 'Private relink evidence only. Release and license review remain separate.'
