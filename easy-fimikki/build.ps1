# Run from PowerShell with Docker Desktop running. The Ubuntu toolchain stays in this container.
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
function Invoke-EasyDocker {
    docker @args
    if ($LASTEXITCODE -ne 0) { throw "Docker failed: $args" }
}
$builder='easy-fimikki-build'
if ((docker ps -a --format '{{.Names}}') -notcontains $builder) {
    Invoke-EasyDocker run -d --name $builder --mount "type=bind,source=$PSScriptRoot\engine,target=/source,readonly" ubuntu:24.04 sleep infinity
}
Invoke-EasyDocker start $builder
Invoke-EasyDocker exec $builder bash -lc 'set -eo pipefail
if ! test -f /opt/buildscripts/emscripten/lib/cmake/liblcf/liblcf-config.cmake; then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends build-essential cmake ninja-build git ca-certificates ccache meson curl wget python3 pkg-config autoconf automake libtool unzip xz-utils patch
  cd /opt
  if ! test -d buildscripts; then
    curl -fsSL --retry 3 https://codeload.github.com/EasyRPG/buildscripts/tar.gz/b3ed5f25c0aa9d3cfac39cec7d3e9e0614f68c7d | tar xz
    mv buildscripts-b3ed5f25c0aa9d3cfac39cec7d3e9e0614f68c7d buildscripts
  fi
  cd buildscripts/emscripten
  BUILD_LIBLCF=1 bash 0_build_everything.sh
fi'
Invoke-EasyDocker cp compile.sh "${builder}:/compile.sh"
Invoke-EasyDocker exec $builder bash /compile.sh
Invoke-EasyDocker cp "${builder}:/publish/." .
