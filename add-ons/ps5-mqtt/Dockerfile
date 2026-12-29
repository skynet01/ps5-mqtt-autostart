ARG BUILD_FROM=ghcr.io/home-assistant/amd64-base:3.24

# Node.js comes from the official image: Alpine's nodejs package trails Node's
# security releases. Keep its version equal to package.json's engines.node
# (ps5-mqtt/server/image checks the built image) and its Alpine release equal
# to BUILD_FROM's, because the node binary links against that release's musl,
# libstdc++ and libatomic.
FROM node:26.15.1-alpine3.24 AS node

FROM debian:bookworm-slim AS reactor-runtime
ARG TARGETARCH
# Reactor v0.1.0 from its release tarball (macros, licenses), with the binary
# swapped for one built with add-ons/common/reactor/title-prefix.patch
# (title_match: prefix) for each architecture, published as release assets.
# Patched builds (title-prefix.patch) for each architecture, from this repo.
ARG REACTOR_PATCHED_BASE=https://github.com/skynet01/ps5-mqtt-autostart/releases/download/reactor-v0.1.0-prefix.1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl libgcc-s1
RUN set -eux; \
    case "$TARGETARCH" in \
      amd64) reactor_arch=x86_64; triplet=x86_64-linux-gnu; loader=ld-linux-x86-64.so.2; checksum=6c0cf800057b77275444c3bdc80f958e8ec674dc57004befe4759bfdc7b2d632; patched=e964f22c945d44acdb5e4c9ebc9faa9616b74487d7faddf11b19f5277fd4eb58 ;; \
      arm64) reactor_arch=arm64; triplet=aarch64-linux-gnu; loader=ld-linux-aarch64.so.1; checksum=2ee37a4b57a9a0f78951b44baf3ed15bfe26a984c3928c91524a6e5352c911ce; patched=f27113be7f3abcfa393a6623688b3952bd789ba8d9d375e039a03fc459402fe1 ;; \
      *) exit 1 ;; \
    esac; \
    archive="reactor-v0.1.0-linux-${reactor_arch}.tar.gz"; \
    curl -fsSL --retry 3 "https://gitlab.com/api/v4/projects/88982436/packages/generic/reactor/v0.1.0/$archive" -o "/tmp/$archive"; \
    echo "$checksum  /tmp/$archive" | sha256sum -c -; \
    mkdir -p /opt/psreactor/glibc; \
    tar -xzf "/tmp/$archive" -C /opt/psreactor --strip-components=1 \
      "${archive%.tar.gz}/reactor" "${archive%.tar.gz}/builtin-macros" \
      "${archive%.tar.gz}/LICENSE" "${archive%.tar.gz}/THIRD_PARTY_NOTICES.md" \
      "${archive%.tar.gz}/licenses"; \
    # Swap in the patched binary (title_match: prefix) and mark it for the app.
    curl -fsSL --retry 3 "$REACTOR_PATCHED_BASE/reactor-linux-$TARGETARCH" -o /tmp/reactor-patched; \
    echo "$patched  /tmp/reactor-patched" | sha256sum -c -; \
    install -m 755 /tmp/reactor-patched /opt/psreactor/reactor; \
    touch /opt/psreactor/title-prefix; \
    cp -L "/lib/$triplet/$loader" /opt/psreactor/ld-linux.so; \
    cp -L "/lib/$triplet/libc.so.6" "/lib/$triplet/libm.so.6" "/lib/$triplet/libgcc_s.so.1" /opt/psreactor/glibc/; \
    cp -L /usr/share/doc/libc6/copyright /opt/psreactor/licenses/debian-libc6.txt; \
    cp -L /usr/share/doc/libgcc-s1/copyright /opt/psreactor/licenses/debian-libgcc-s1.txt; \
    printf '%s\n' '#!/bin/sh' 'exec /opt/psreactor/ld-linux.so --library-path /opt/psreactor/glibc /opt/psreactor/reactor "$@"' > /opt/psreactor/launch; \
    chmod 755 /opt/psreactor/launch

FROM $BUILD_FROM

ENV LANG=C.UTF-8
ARG BUILD_VERSION

COPY --from=reactor-runtime /opt/psreactor /opt/psreactor
ENV PS5_MQTT_REACTOR_PATH=/opt/psreactor/launch
RUN /opt/psreactor/launch --version && /opt/psreactor/launch macros show media-menu >/dev/null

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm

# The shared libraries the node binary needs. libatomic is for amd64 only: the
# arm64 binary does not link against it.
RUN apk add --no-cache libstdc++ libatomic && \
    ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

# Pinned: 0.4.1 plus standby-patch.sh is what this add-on is tested with.
# playactor 0.5.0 (2026-12-01) ships the same standby fix natively.
RUN npm i -g playactor@0.4.1
COPY standby-patch.sh /opt/ps5-mqtt-standby-patch.sh
RUN sh /opt/ps5-mqtt-standby-patch.sh
RUN mkdir -p ~/.config/playactor

RUN mkdir -p /app/ps5-mqtt

# Prebuilt server and web UI (scripts/package-addon.sh refreshes it).
COPY app/ ./app/ps5-mqtt/
COPY run.sh ./app/ps5-mqtt/run.sh

# The PS5 helper payload for Running app, Close game and Open app
# (built from ps5-helper/ with ps5-helper/build.sh).
COPY ps5-mqtt-helper.elf /app/ps5-mqtt/ps5-mqtt-helper.elf
ENV PS5_MQTT_HELPER_ELF=/app/ps5-mqtt/ps5-mqtt-helper.elf

RUN cd /app/ps5-mqtt/server && \
    npm install --omit=dev --omit=optional

# set permissions for the Home Assistant add-on startup script
RUN chmod a+x /app/ps5-mqtt/run.sh

EXPOSE 8645

ENTRYPOINT ["/app/ps5-mqtt/run.sh"]
