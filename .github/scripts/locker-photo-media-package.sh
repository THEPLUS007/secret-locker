#!/usr/bin/env bash
set -euo pipefail

dock="${1:?runner stage directory required}"
mkdir -p "$dock/runtime"
cd supabase/functions/locker-photo-media
sha256sum -c <<'SUMS'
04ba87e737f08976dd71d5970a1cd31dcc717922f8cf3cb44b3dc6f3ec50a12f  package-edge.sh
a246a1d41ca8adaa74707590ac0e2495ea8a74faa7d290f5a9db98eafdb57ed6  index.ts
5a06ce556cce4d02f9c371fd7b0bea179b96b81d0474c8e93e39da091c91c313  handler.mjs
e270b7028261a89a3c81bd9cbf04118e6ee617aa38f03f7d19a578ca9745ce98  exif.mjs
2f195a71ee818e81b2a8e0930b6ec0c7f583139cd3231bbb22a7247f3c690e65  jpeg-codec.ts
86ce769e75e15919b8cd280d6c5bc232457ba1eb08df8d0c253e03237fc38f00  jpeg.mjs
72da2672d6f2d1b068801f09821952ad0e680093997dbe4ca414735621ffd2a2  png.mjs
SUMS
curl --proto '=https' --tlsv1.2 -fsSL --max-time 120             https://github.com/supabase/slim-services/releases/download/edge-runtime-v1.79.3-r0/edge-runtime-v1.79.3-r0-linux-amd64.tar.zst             -o "$dock/runtime.tar.zst"
printf '%s  %s\n' 60f4f8fde498e0a6cb3320317d254e29fed512ec2531438bd34ba715465b41f8 "$dock/runtime.tar.zst" | sha256sum -c -
tar --zstd -xf "$dock/runtime.tar.zst" -C "$dock/runtime"
bash package-edge.sh "$dock/runtime/bin/edge-runtime" "$dock/media.eszip" --stage-dir "$dock/stage"
