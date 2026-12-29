#!/bin/sh
# Rebuild the server and web UI and copy the result into add-ons/ps5-mqtt/app,
# which the add-on's Dockerfile copies into the image. Run after changing
# anything under ps5-mqtt/ and commit the refreshed app/ folder with it.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
yarn build
cd ps5-mqtt/server
rm -rf .packaged
PREPARE_ONLY=1 SKIP_BUILD=1 yarn package
rm -rf "$root/add-ons/ps5-mqtt/app"
cp -R .packaged/app "$root/add-ons/ps5-mqtt/app"
rm -rf .packaged
cp "$root/docs/DOCS.md" "$root/add-ons/ps5-mqtt/DOCS.md"
echo "add-ons/ps5-mqtt/app and DOCS.md refreshed"
