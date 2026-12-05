set -eu
D=/usr/local/lib/node_modules/playactor/dist
S=$D/remoteplay/session.js
B=$D/cli/commands/standby.js

if grep -q 'ha-fix: PR71' "$S" && grep -q 'ha-fix: PR71' "$B"; then
  echo "already patched"; exit 0
fi
# playactor 0.5.0+ skips the login for standby itself.
if grep -q 'ConnectionIntent.STANDBY' "$S" && grep -q 'ConnectionIntent.STANDBY' "$B"; then
  echo "playactor already skips the standby login"; exit 0
fi

[ -f "$S.orig" ] || cp "$S" "$S.orig"
[ -f "$B.orig" ] || cp "$B" "$B.orig"

grep -q 'yield socket.execute(new login_1.RemotePlayLoginProc(config));' "$S"
grep -q 'device.openConnection(deviceSpec.connectionConfig)' "$B"

sed -i 's|yield socket.execute(new login_1.RemotePlayLoginProc(config));|if (config.intent !== "standby") { yield socket.execute(new login_1.RemotePlayLoginProc(config)); } // ha-fix: PR71|' "$S"
sed -i 's|device.openConnection(deviceSpec.connectionConfig)|device.openConnection(Object.assign({}, deviceSpec.connectionConfig, { intent: "standby" })) /* ha-fix: PR71 */|' "$B"

node --check "$S"
node --check "$B"
echo "patched"
