#!/usr/bin/env bash
# Build only; it never deploys. --stage-dir retains the single-function input
# that the Supabase CLI can bundle with Docker, not with --use-api.
usage() {
  printf '%s\n' 'Usage: bash package-edge.sh /absolute/path/edge-runtime new-output.eszip [--stage-dir /absolute/new-dir]' >&2
  exit 2
}
if [[ $# != 2 && $# != 4 ]]; then usage; fi
if [[ "$1" != /* || ! -x "$1" || -e "$2" ]]; then usage; fi
if [[ $# = 4 && ( "$3" != --stage-dir || "$4" != /* || -e "$4" ) ]]; then usage; fi
edge="$1"
out="$(cd -- "$(dirname -- "$2")" && pwd -P)/$(basename -- "$2")"
src="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
keep=0
if [[ $# = 4 ]]; then
  project="$4"
  mkdir -- "$project"
else
  project="$(mktemp -d)"
fi
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"; if [[ "$keep" = 0 ]]; then rm -rf -- "$project"; fi' EXIT
stage="$project/supabase/functions/locker-photo-media"
mkdir -p -- "$stage/node_modules/@imagemagick/magick-wasm"
printf '%s\n' 'project_id = "locker-photo-media-stage"' > "$project/supabase/config.toml"
for name in index.ts handler.mjs exif.mjs jpeg-codec.ts jpeg.mjs png.mjs; do
  cp -- "$src/$name" "$stage/"
done
curl --proto '=https' --tlsv1.2 -fsSL --max-time 90 \
  https://registry.npmjs.org/@imagemagick/magick-wasm/-/magick-wasm-0.0.47.tgz \
  -o "$stage/magick-wasm.tgz"
package="$stage/node_modules/@imagemagick/magick-wasm"
python3 - "$stage/magick-wasm.tgz" <<'PY'
import base64, hashlib, hmac, pathlib, sys
expected = 'RaFsyqRNx2o6RfLEVdYLoj9HbEG3vO0boZjQoVPBvk4O8rQPjXzeh54ttLDW8RfTj9WGYshtCccs0D+khPsYGQ=='
actual = base64.b64encode(hashlib.sha512(pathlib.Path(sys.argv[1]).read_bytes()).digest()).decode()
if not hmac.compare_digest(actual, expected):
    sys.exit('Pinned npm archive integrity mismatch')
PY
# This version's default ./magick.wasm export resolves to dist/x86/magick.wasm.
# The alternate ./x64/magick.wasm export is never requested by this function.
tar -xzf "$stage/magick-wasm.tgz" --strip-components=1 -C "$package" --exclude='package/dist/x64/magick.wasm'
printf '%s\n' '{"name":"locker-photo-media-edge-build","private":true,"dependencies":{"@imagemagick/magick-wasm":"0.0.47"}}' > "$stage/package.json"
# Match the CLI v3 Docker bundler's project-root working directory. A
# function-local package.json and no import map keep package JSON discovery
# enabled (do not add a deno.json to the isolated deployment stage).
(cd -- "$project" && env -u DENO_NO_PACKAGE_JSON DENO_DIR="$scratch/deno-cache" \
  "$edge" bundle --entrypoint "$stage/index.ts" --output "$scratch/media.eszip" --timeout 45)
python3 - "$scratch/media.eszip" "$package" <<'PY'
import hashlib, json, pathlib, sys
bundle_path, package_path = map(pathlib.Path, sys.argv[1:])
bundle = bundle_path.read_bytes()
manifest = json.loads((package_path / 'package.json').read_bytes())
if manifest['exports']['./magick.wasm'] != './dist/x86/magick.wasm':
    sys.exit('Unexpected package default WASM export')
asset = (package_path / 'dist/x86/magick.wasm').read_bytes()
if hashlib.sha256(asset).hexdigest() != 'c4a8388424d5cd4989918ac953bb977d6c7ddccc1a76ad2a95fe3eeda86c0157':
    sys.exit('Unexpected default WASM content')
if (package_path / 'dist/x64/magick.wasm').exists() or bundle.count(asset) != 1:
    sys.exit('Expected one copy of the default WASM and no alternate WASM')
if not (package_path / 'LICENSE').is_file() or not (package_path / 'NOTICE').is_file():
    sys.exit('Missing upstream license or notices')
if len(bundle) > 20_000_000:
    sys.exit(f'Uncompressed ESZip exceeds the 20 MB target: {len(bundle)} bytes')
print(f'ESZip: {len(bundle)} bytes; SHA-256 {hashlib.sha256(bundle).hexdigest()}')
PY
# Supabase CLI v3 compresses with Brotli quality 6 and prefixes EZBR.
# Verify that wire-format sizing and round-trip can be reproduced, offline.
node - "$scratch/media.eszip" <<'JS'
const fs = require('node:fs');
const z = require('node:zlib');
const eszip = fs.readFileSync(process.argv[2]);
const ezbr = Buffer.concat([
  Buffer.from('EZBR'),
  z.brotliCompressSync(eszip, {params: {[z.constants.BROTLI_PARAM_QUALITY]: 6}}),
]);
if (!z.brotliDecompressSync(ezbr.subarray(4)).equals(eszip)) throw Error('EZBR round-trip mismatch');
if (ezbr.length > 20_000_000) throw Error(`EZBR exceeds the 20 MB target: ${ezbr.length}`);
console.log(`CLI-format EZBR: ${ezbr.length} bytes (simulated wire body; never sent)`);
JS
rm -- "$stage/magick-wasm.tgz"
(set -o noclobber; cat -- "$scratch/media.eszip" > "$out")
if [[ $# = 4 ]]; then
  keep=1
  printf 'Local Supabase stage: %s\n' "$project"
fi
