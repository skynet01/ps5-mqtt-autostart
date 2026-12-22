ARG BUILD_FROM=ghcr.io/home-assistant/amd64-base:3.24

# Node.js comes from the official image: Alpine's nodejs package trails Node's
# security releases. Keep its version equal to package.json's engines.node
# (ps5-mqtt/server/image checks the built image) and its Alpine release equal
# to BUILD_FROM's, because the node binary links against that release's musl
# and libstdc++.
FROM node:26.15.1-alpine3.24 AS node

FROM debian:bookworm-slim AS reactor-runtime
ARG TARGETARCH
# Reactor v0.1.0 with reactor/title-prefix.patch (title_match: prefix), built by
# reactor/build.sh for arm64. The release tarball supplies the macros and licenses.
COPY reactor/out/reactor /tmp/reactor-patched
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl libgcc-s1
RUN set -eux; \
    case "$TARGETARCH" in \
      amd64) reactor_arch=x86_64; triplet=x86_64-linux-gnu; loader=ld-linux-x86-64.so.2; checksum=6c0cf800057b77275444c3bdc80f958e8ec674dc57004befe4759bfdc7b2d632 ;; \
      arm64) reactor_arch=arm64; triplet=aarch64-linux-gnu; loader=ld-linux-aarch64.so.1; checksum=2ee37a4b57a9a0f78951b44baf3ed15bfe26a984c3928c91524a6e5352c911ce ;; \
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
    # The patched build is arm64 only; amd64 keeps the release binary (exact match).
    if [ "$TARGETARCH" = arm64 ]; then install -m 755 /tmp/reactor-patched /opt/psreactor/reactor && touch /opt/psreactor/title-prefix; fi; \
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

RUN apk add --no-cache --virtual .build-dependencies \
    make gcc g++ linux-headers udev git python3 && \
    apk add --no-cache libstdc++ && \
    ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

RUN mkdir -p ~/.config/playactor

RUN mkdir -p /app/ps5-mqtt

COPY ps5-mqtt/server/.packaged/ ./app/ps5-mqtt/
COPY run.sh ./app/ps5-mqtt/run.sh

RUN cd /app/ps5-mqtt/server && \
    npm install --omit=dev --omit=optional

# The server matches playactor's error text, so the CLI it shells out to has to
# be the copy it depends on, not whatever release is newest at build time.
# https://github.com/FunkeyFlo/ps5-mqtt/issues/719
ENV PATH="/app/ps5-mqtt/server/node_modules/.bin:${PATH}"

# set permissions for the Home Assistant add-on startup script
RUN chmod a+x /app/ps5-mqtt/run.sh

EXPOSE 8645

ENTRYPOINT ["/app/ps5-mqtt/run.sh"]
