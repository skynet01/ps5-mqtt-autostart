#!/bin/sh
# Builds ps5-mqtt-helper.elf in a Debian container with the PS5 payload SDK
# and copies it to add-ons/ps5-mqtt/, where the add-on's Dockerfile takes it.
# Needs Docker. The same inputs give the same file (checked by
# .github/workflows/ps5-helper.yml).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
SDK_URL=https://github.com/ps5-payload-dev/sdk/releases/download/v0.50/ps5-payload-sdk.zip
SDK_SHA256=2993a69e52fea04a32bf1753318fc60b3f918ab635bdf946870e7d1849557bb2
docker run --rm -v "$here:/src:ro" -v "$root/add-ons/ps5-mqtt:/out" debian:trixie sh -euc "
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends clang-18 lld-18 llvm-18 make wget unzip ca-certificates >/dev/null
  cd /tmp
  wget -q '$SDK_URL'
  echo '$SDK_SHA256  ps5-payload-sdk.zip' | sha256sum -c -
  unzip -q ps5-payload-sdk.zip -d /opt
  cp -r /src /tmp/build
  cd /tmp/build
  LLVM_CONFIG=/usr/bin/llvm-config-18 PS5_PAYLOAD_SDK=/opt/ps5-payload-sdk make -B
  cp ps5-mqtt-helper.elf /out/ps5-mqtt-helper.elf
  sha256sum /out/ps5-mqtt-helper.elf
"
