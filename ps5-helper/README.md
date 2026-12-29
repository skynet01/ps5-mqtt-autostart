# PS5 helper

A small payload for jailbroken PS5s that gives the add-on what PlayStation's
network protocols can't: the running apps, closing the game in front, and
opening an app by its title id. When a Running app, Close game or Open app
entity is used (`apps_helper: true`), the add-on sends it to the console's ELF
loader (port 9021), or starts it through Payload Manager (port 8084) and deletes
the upload. It listens on port 9095, answers one request per
connection, and exits a minute after the last one. Each copy carries a
random token, made when the add-on starts and written into it after `@@PS5MQTT-HELPER-TOKEN@@`, and
refuses requests without that token; a copy that was never given one refuses
everything.

Build it with Docker:

```sh
sh ps5-helper/build.sh
```

It uses the [PS5 payload SDK](https://github.com/ps5-payload-dev/sdk) v0.50
and Debian's clang 18, and writes `add-ons/ps5-mqtt/ps5-mqtt-helper.elf`,
which the add-on's image includes. The build is reproducible; the PS5 helper
workflow fails if the committed file doesn't match its source.

`json_text.h` decodes the names in `param.json`. Its test runs anywhere:

```sh
cc -Wall -Wextra -Werror -o /tmp/t ps5-helper/test_json_text.c && /tmp/t
```

Protocol, one line in and one JSON line out:

```text
<token> list            {"ok":true,"running":{"title_id":"PPSA01411","name":"..."},"apps":[...]}
<token> close           {"ok":true,"closed":"PPSA01411","how":"system"}
<token> launch PPSA01411  {"ok":true,"launched":"PPSA01411","app_id":40970}
<token> quit            {"ok":true}
                        {"ok":false,"error":"PPSA01411 is still open after 5 seconds"}
```

Tested on firmware 9.60 with elfldr and kstuff-ng, and on 13.60 with WebKit
Autoloader and Payload Manager 0.6.6. The approach follows the
SDK's `ps` sample and [websrv](https://github.com/ps5-payload-dev/websrv)
(John Törnblom) and [ps5upload](https://github.com/phantomptr/ps5upload)'s
helper; no code is taken from them.
