ARG BUILD_FROM=ghcr.io/home-assistant/amd64-base:3.21

FROM debian:bookworm-slim AS reactor-runtime
ARG TARGETARCH
# Reactor v0.1.0 from its release tarball (macros, licenses). On arm64 the
# binary is swapped for one built with add-ons/common/reactor/title-prefix.patch
# (title_match: prefix), published as a release asset of this repository.
ARG REACTOR_PATCHED_URL=https://github.com/skynet01/ps5-mqtt-autostart/releases/download/reactor-v0.1.0-prefix.1/reactor-linux-arm64
ARG REACTOR_PATCHED_SHA256=f27113be7f3abcfa393a6623688b3952bd789ba8d9d375e039a03fc459402fe1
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
    if [ "$TARGETARCH" = arm64 ]; then \
      curl -fsSL --retry 3 "$REACTOR_PATCHED_URL" -o /tmp/reactor-patched; \
      echo "$REACTOR_PATCHED_SHA256  /tmp/reactor-patched" | sha256sum -c -; \
      install -m 755 /tmp/reactor-patched /opt/psreactor/reactor; \
      # Tells the app this Reactor understands title_match (Starts with).
      touch /opt/psreactor/title-prefix; \
    fi; \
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

RUN apk add --no-cache --virtual .build-dependencies \
    make gcc g++ linux-headers udev git python3 && \
    apk add --no-cache "nodejs>=22.23.4" npm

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

RUN cd /app/ps5-mqtt/server && \
    npm install --omit=dev --omit=optional

# set permissions for the Home Assistant add-on startup script
RUN chmod a+x /app/ps5-mqtt/run.sh

EXPOSE 8645

ENTRYPOINT ["/app/ps5-mqtt/run.sh"]
