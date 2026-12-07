#!/bin/sh
# Start script for the standalone image. Settings come from environment
# variables and, for this fork's options (autostart, status checks, power
# off), from /config/options.json in the same format as the add-on.
set -e

if [ -z "${CONFIG_PATH:-}" ] && [ -f /config/options.json ]; then
    export CONFIG_PATH=/config/options.json
fi
export DEBUG="${DEBUG:-@ha:ps5:*}"

echo Starting PS5-MQTT...
exec node /app/ps5-mqtt/server/dist/index.js
