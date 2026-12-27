#!/usr/bin/env bash
set -euo pipefail
emcc --version
emcc --version | head -1 | grep -E '(^| )7\.0\.5( |$)'
cd /output
for name in converter libheif libde265; do
  mkdir "$name"
  tar -xf "/inputs/$name.tar" -C "$name"
done
emcmake cmake -S libde265 -B de-build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
  -DENABLE_DECODER=ON -DENABLE_ENCODER=OFF -DENABLE_SDL=OFF -DENABLE_SIMD=OFF \
  -DENABLE_SHERLOCK265=OFF -DENABLE_INTERNAL_DEVELOPMENT_TOOLS=OFF -DWITH_FUZZERS=OFF
cmake --build de-build --parallel 2 --target de265
# Mirror libde265's public install layout using the two headers of the
# static library target. The version header is generated in the build tree.
mkdir -p de-stage/include/libde265 de-stage/lib
cp libde265/libde265/de265.h de-build/libde265/de265-version.h de-stage/include/libde265/
cp de-build/libde265/libde265.a de-stage/lib/
# Match the pinned converter: omit libheif's JS Embind header for this C ABI build.
emcmake cmake -S libheif -B heif-build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
  -DCMAKE_CXX_FLAGS=-DLIBHEIF_BOX_EMSCRIPTEN_H \
  -DBUILD_TESTING=OFF -DWITH_EXAMPLES=OFF -DENABLE_PLUGIN_LOADING=OFF \
  -DENABLE_MULTITHREADING_SUPPORT=OFF -DENABLE_PARALLEL_TILE_DECODING=OFF \
  -DWITH_LIBDE265=ON -DLIBDE265_INCLUDE_DIR=/output/de-stage/include \
  -DLIBDE265_LIBRARY=/output/de-stage/lib/libde265.a \
  -DWITH_X265=OFF -DWITH_DAV1D=OFF -DWITH_SvtEnc=OFF -DWITH_RAV1E=OFF \
  -DWITH_AOM_DECODER=OFF -DWITH_AOM_ENCODER=OFF -DWITH_X264=OFF \
  -DWITH_OpenH264_DECODER=OFF -DWITH_OpenH264_ENCODER=OFF \
  -DWITH_JPEG_DECODER=OFF -DWITH_JPEG_ENCODER=OFF -DWITH_OpenJPEG_DECODER=OFF \
  -DWITH_OpenJPEG_ENCODER=OFF -DWITH_FFMPEG_DECODER=OFF -DWITH_VVDEC=OFF \
  -DWITH_VVENC=OFF -DWITH_UVG266=OFF -DWITH_KVAZAAR=OFF -DWITH_LIBSHARPYUV=OFF
cmake --build heif-build --parallel 2 --target heif
test -s heif-build/libheif/heif_version.h
em++ converter/build-wasm/wrapper/main.cpp -Ilibheif/libheif/api -Iheif-build \
  heif-build/libheif/libheif.a de-stage/lib/libde265.a -o decoder.mjs \
  -O3 -fexceptions -fcxx-exceptions -sMODULARIZE=1 -sEXPORT_ES6=1 -sDYNAMIC_EXECUTION=0 \
  -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=134217728 -sENVIRONMENT=web,worker,node \
  -sFILESYSTEM=0 -sMALLOC=emmalloc -sEXPORTED_RUNTIME_METHODS=HEAPU8 \
  -sEXPORTED_FUNCTIONS=_malloc,_free,_heic_decode,_heic_image_count,_heic_decode_at,_heic_result_free
