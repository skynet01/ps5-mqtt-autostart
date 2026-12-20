# Standalone image for Home Assistant Container (Docker) setups, without HA OS
# or the Supervisor. Build it from the repository root:
#
#   docker build -f docker/Dockerfile -t ps5-mqtt-autoloader .
#
# or let docker compose build it straight from GitHub (see docs/DOCKER.md).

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

FROM alpine:3.21

ENV LANG=C.UTF-8

# tini reaps any orphaned child processes as PID 1.
RUN apk add --no-cache "nodejs>=22.23.4" npm tini

COPY --from=reactor-runtime /opt/psreactor /opt/psreactor
ENV PS5_MQTT_REACTOR_PATH=/opt/psreactor/launch
RUN /opt/psreactor/launch --version && /opt/psreactor/launch macros show media-menu >/dev/null

# Same playactor as the add-on: 0.4.1 plus the standby login fix.
RUN npm i -g playactor@0.4.1
COPY add-ons/ps5-mqtt/standby-patch.sh /opt/ps5-mqtt-standby-patch.sh
RUN sh /opt/ps5-mqtt-standby-patch.sh && mkdir -p ~/.config/playactor

# Prebuilt server and web UI (scripts/package-addon.sh refreshes it).
COPY add-ons/ps5-mqtt/app/ /app/ps5-mqtt/
RUN cd /app/ps5-mqtt/server && npm install --omit=dev --omit=optional
COPY docker/run.sh /app/ps5-mqtt/run.sh
COPY add-ons/ps5-mqtt/ps5-mqtt-helper.elf /app/ps5-mqtt/ps5-mqtt-helper.elf
ENV PS5_MQTT_HELPER_ELF=/app/ps5-mqtt/ps5-mqtt-helper.elf
RUN chmod a+x /app/ps5-mqtt/run.sh

ENV CREDENTIAL_STORAGE_PATH=/config/credentials.json \
    PSN_AUTH_STORE_DIR=/config \
    FRONTEND_PORT=8645

EXPOSE 8645

ENTRYPOINT ["/sbin/tini", "--", "/app/ps5-mqtt/run.sh"]
