#!/bin/sh
# Build Reactor v0.1.0 with title-prefix.patch for linux-arm64 (run on an arm64
# Docker host). Writes ./out/reactor. Matches upstream CI: node:26-bookworm.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$here/out"
# Thin LTO: upstream's fat LTO link needs more than 3 GB and was OOM-killed.
docker run --rm --memory "${MEMORY:-4g}" -e CARGO_BUILD_JOBS="${JOBS:-2}" \
  -e CARGO_PROFILE_RELEASE_LTO="${LTO:-thin}" \
  -v "$here:/work" -w /src node:26-bookworm sh -euxc '
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      cmake make gcc g++ pkg-config python3 python3-protobuf protobuf-compiler \
      libssl-dev libevent-dev zlib1g-dev libzstd-dev libclang-dev clang git ca-certificates curl
    git clone --depth 1 --branch v0.1.0 https://gitlab.com/psreactor/core.git /src
    git submodule update --init --depth 1 third_party/chiaki-ng
    git -C third_party/chiaki-ng submodule update --init --depth 1 \
      third-party/nanopb third-party/jerasure third-party/gf-complete third-party/curl
    git apply /work/title-prefix.patch
    curl -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain none --profile minimal
    export PATH="$HOME/.cargo/bin:$PATH"
    cargo test --release --locked -p reactor -- reading_matches select_title_step_rejects_bad_input
    cargo build --release --locked -p reactor
    install -m 755 target/release/reactor /work/out/reactor
    /work/out/reactor --version
  '
