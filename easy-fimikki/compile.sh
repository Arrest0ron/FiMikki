#!/bin/bash
set -eo pipefail
export EASYRPG_BUILDSCRIPTS=/opt/buildscripts
prefix=$EASYRPG_BUILDSCRIPTS/emscripten
source "$prefix/emsdk-portable/emsdk_env.sh"
mkdir -p /work
cd /work
# Preserve timestamps on unchanged files for incremental builds on Windows.
tar -C /source --exclude=.git --exclude=build -cf - . | tar -xf -
cmake -S . -B /out -G Ninja \
  -DCMAKE_TOOLCHAIN_FILE="$EMSDK/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake" \
  -DPLAYER_PREFIX_PATH_APPEND="$prefix" -DPLAYER_FIND_ROOT_PATH_APPEND=ON \
  -DCMAKE_PREFIX_PATH="$prefix" -DCMAKE_CXX_COMPILER_LAUNCHER=ccache \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_CXX_FLAGS_RELEASE="-O2 -DNDEBUG" \
  -DPLAYER_JS_BUILD_SHELL=OFF -DPLAYER_JS_OUTPUT_NAME=easy -DPLAYER_JS_GAME_URL=games/ \
  -DPLAYER_JS_AUDIO_WORKLETS=OFF -DPLAYER_TARGET_PLATFORM=SDL2
cmake --build /out -j 10
mkdir -p /publish
cp /out/easy*.js /out/easy*.wasm /publish/
