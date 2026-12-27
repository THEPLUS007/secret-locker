#!/usr/bin/env bash
set -euo pipefail

mode=$1
work=$2
scripts=$(cd "$(dirname "$0")" && pwd)
image=$(cat "$scripts/emscripten-image.txt")
mkdir -p "$work/evidence"
if [[ ! $image =~ ^emscripten/emsdk@sha256:[0-9a-f]{64}$ ]]; then
  echo 'BLOCKED: independently verify and commit the official Emscripten 7.0.5 amd64 image digest.' >&2
  exit 1
fi

checkout() {
  local name=$1 url=$2 commit=$3
  git init -q "$work/$name.git"
  git -C "$work/$name.git" fetch -q --depth=1 "$url" "$commit"
  test "$(git -C "$work/$name.git" rev-parse FETCH_HEAD)" = "$commit"
  git -C "$work/$name.git" archive --format=tar "$commit" > "$work/$name.tar"
  printf '%s %s %s\n' "$name" "$url" "$commit" >> "$work/evidence/sources.txt"
}

verify_image() {
  local platform digests
  platform=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")
  test "$platform" = linux/amd64
  digests=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$image")
  grep -Fxq -e "$image" -e "docker.io/$image" <<< "$digests"
}

case "$mode" in
  fetch)
    docker pull --platform linux/amd64 "$image"
    verify_image
    version=$(docker run --rm --pull=never --network=none --platform linux/amd64 \
      --cap-drop=ALL --security-opt=no-new-privileges --entrypoint /bin/bash "$image" -ec \
      'test "$(uname -m)" = x86_64; emcc --version')
    grep -Eq '(^|[[:space:]])7\.0\.5([[:space:]]|$)' <<< "${version%%$'\n'*}"
    printf '%s\n' "$image" 'linux/amd64' "$version" > "$work/evidence/toolchain.txt"
    checkout converter https://github.com/keeratita/heic-converter.git 2f42432e2ff21f7b56e538241f70457dfd89b9e6
    checkout libheif https://github.com/strukturag/libheif.git 12a259a5882dd99d45ec5fc77e296a3b620d1e2e
    checkout libde265 https://github.com/strukturag/libde265.git ba62bf4cfb3242f3bf0a45617ff09e35236e4d82
    curl -fsSL --proto '=https' --max-time 30 \
      'https://raw.githubusercontent.com/thorsted/digicam_corpus/master/Apple/iPhone%20XR/IMG_3578.HEIC' \
      -o "$work/xr.heic"
    (cd "$work"
      echo 'ff8c34fb8e5b953e9aabfad47890368b8b7ffbc1a8edf3f1e6952b6f643e1a35  xr.heic' | sha256sum -c -
      sha256sum converter.tar libheif.tar libde265.tar xr.heic > evidence/input-sha256.txt
    )
    ;;
  verify)
    verify_image
    (cd "$work"; sha256sum -c evidence/input-sha256.txt)
    for attempt in 1 2; do
      mkdir "$work/build$attempt"
      log="$work/evidence/build$attempt.txt"
      if docker run --rm --pull=never --network=none --platform linux/amd64 \
        --cap-drop=ALL --security-opt=no-new-privileges --user "$(id -u):$(id -g)" \
        -e HOME=/output -e EM_CACHE=/output/cache -e SOURCE_DATE_EPOCH=0 \
        -v "$work:/inputs:ro" -v "$scripts:/audit:ro" -v "$work/build$attempt:/output" \
        --entrypoint /bin/bash "$image" /audit/build.sh > "$log" 2>&1; then
        continue
      else
        status=$?
        printf 'Offline build %s failed (exit %s). Last build log lines:\n' "$attempt" "$status" >&2
        LC_ALL=C tail -n 50 "$log" | LC_ALL=C tr -cd '\11\12\40-\176' | cut -c1-400 | sed 's/^/build | /' >&2
        exit "$status"
      fi
    done
    for name in decoder.mjs decoder.wasm; do
      cmp "$work/build1/$name" "$work/build2/$name"
    done
    (cd "$work/build1"; sha256sum decoder.mjs decoder.wasm) > "$work/evidence/rebuild.txt"
    node "$scripts/memory.mjs" "$work/build1/decoder.wasm" > "$work/evidence/memory.txt"
    # Run the code in a fresh network namespace, including malformed-input preflight.
    sudo unshare --net -- runuser -u "$(id -un)" --       timeout -k 2s 12s "$(command -v node)" "$scripts/decode.mjs"       "$work/build1" "$work/xr.heic" > "$work/evidence/decode.txt"
    ;;
  *) exit 2 ;;
esac
