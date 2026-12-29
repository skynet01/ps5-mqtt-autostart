# Configuration

## Pair a PS5 offline

Wake the PS5 and select **Pair offline** on its card in the web UI. Enter the
Base64 account ID for the active user. On the PS5, open **Settings > System >
Remote Play > Link Device** and enter the eight-digit PIN in the web UI.
Pairing saves the Remote Play registration locally. PSN sign-in is optional.

If the log says Takion received no init ACK, the Remote Play stream timed out
before launch. If it keeps happening,
check UDP traffic between the host and PS5. Docker needs `network_mode: host`.

## Open a game or app on wake

If Remote Play is busy or still starting, the add-on waits five seconds
before trying again. If the home screen is missing, it waits nine seconds
and tries the menu after two misses. It allows 30 seconds for retries,
with one retry even if the first connection takes longer. It stops retrying
once Reactor presses Cross. If the PS5 stops at the profile screen after
a full shutdown, select a profile on the console.

Autostart is set in the add-on's **autostart** options and applies to every
PS5 the add-on finds. Turn it off with `enabled: false`. A console that is
already on when the add-on starts isn't treated as a wake.

When the PS5 wakes, PS5 MQTT waits for the configured delay. It then checks
that the console is awake, that no game is running and that the probe port is
closed. If all three pass, it uses the console's existing Remote Play
registration to open the chosen home tab and find the tile by name. The game or
app needs to be installed on the console. A Remote Play session can interrupt a
controller signed in to the same profile. The add-on connects once: with
`go_to_games` it stays connected until that is done, unless `verify_seconds` is
over 120. The add-on includes
[Reactor 0.1.0](https://gitlab.com/psreactor/core/-/tree/v0.1.0) for this step.

Set what opens under the add-on's **autostart** options:

```yaml
autostart:
  enabled: true # autostart on or off for every PS5
  tab: Games # Games or Media: the home tab the tile is on
  title: "Ratchet & Clank" # the tile's name as the PS5 shows it, or its start
  title_match: Starts with # or Exact: the whole name must match
  delay_seconds: 0 # wait this long after the wake (0-300)
  probe_port: 50431 # skip if the PS5 accepts a connection here; 0 = off
  skip_if_game_running: false # skip when a game is running (needs PSN)
  go_home_first: false # press PS, then go Home, before opening the tab
  verify_seconds: 0 # wait this long after launch before the next two run
  go_to_games: false # then, port up: go back to the Games tab
  restart_if_port_closed: false # then, port closed: restart the PS5
```

The probe only lets the launch go ahead when the PS5 refuses the connection. A
timeout or any other network error also skips the launch.

The PS5 doesn't report a game running in the background, so the game check
relies on PSN presence and only works with a PSN account in `psn_accounts`.
That's why it's off by default.
PSN presence doesn't show homebrew; use the probe port for that. Without a PSN
account the check only catches a game the console reports in the foreground.

With `title_match: Starts with`, the first tile whose name starts with the
title, followed by a space, punctuation or the end of the name, opens. This
helps with long names and version numbers: `My App` matches "My App v1.2.3". Use whole words: `My Ap` matches nothing. The
add-on's patched Reactor build provides this; the official Reactor release only
matches whole names.

If the add-on goes along the row but can't find the app, look for `Titles read:`
in the add-on log. It lists every tile name as the screen reader saw it. Copy
yours from there into `title`, even if a letter is wrong.

To open the app over a running game, turn `go_home_first` on and
`skip_if_game_running` off. With `go_home_first` on alone, a detected game
still skips the launch.

## Power off

`power_off: Turn off` makes the PS5 switch shut the console down fully (Power
menu, Turn Off PS5) instead of putting it in rest mode. The default is
`Rest mode`. A fully off PS5 can't be woken over the network, so Home
Assistant can't turn it back on; use its PS button.

With `Turn off`, each PS5 also gets a **Rest mode** button
(`button.<ps5>_rest_mode`, or anything published to
`ps5-mqtt/<console id>/set/rest_mode`), which puts it in rest mode instead.

## Running app, Close game and Open app (jailbroken PS5)

PlayStation's network protocols can wake a PS5 and put it in rest mode, but
they can't close a game or open an app by its title id, and only some firmware
says which app is running. With `apps_helper: true` (under **PS5 Power
Settings**), each PS5 gets four more entities:

| Entity                             | What it does                                                                                                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sensor.<ps5>_running_app`         | The game or app in front (`none` when nothing runs, `unknown` until it is read). Its attributes are its `title_id` and `apps`, the running apps with their title ids and names. |
| `button.<ps5>_close_game`          | Closes the game or app in front.                                                                                                                                                |
| `text.<ps5>_open_app`              | Set it to a title id (for example `PPSA01411`) to open that game or app. A game already running is closed first.                                                                |
| `button.<ps5>_refresh_running_app` | Reads the running app again (diagnostic).                                                                                                                                       |

They need a jailbroken PS5, and one of these running on it:

- [Payload Manager](https://github.com/itsPLK/ps5-payload-manager) 0.6.5 or
  newer with its Payload API setting on, which is the default. WebKit
  Autoloader starts it unless you use an `autoload.txt`; then add `pldmgr.elf`
  to that list.
- An ELF loader that takes payloads from the network on port 9021, such as
  elfldr. The one WebKit Autoloader starts takes them only from the PS5 itself.

You don't need to install anything else. When one of the entities is used, the
add-on sends the PS5 a small helper payload (built from `ps5-helper/` in this
repository) and asks it. It tries port 9021 first, then Payload Manager, where
it deletes the uploaded file right after starting it. The helper runs in memory
and exits on its own a minute after the last request. The helper answers
only the add-on: each copy carries a random token, made when the add-on starts,
and refuses requests without it. It listens on port 9095 while it runs.

The sensor updates after each of these commands, and from the add-on's normal
status checks on firmware that reports the running app there. Other firmware
doesn't, so a game you open with the controller shows after you press Refresh
running app. A status check names only the app in front, so `apps` lists the
others only after a command. After the PS5 wakes the sensor is `unknown` until one of the two
says what runs. Nothing is sent to a PS5 that isn't awake; the log says so.

From an automation or script, for example:

```yaml
- action: text.set_value
  target:
    entity_id: text.ps5_open_app
  data:
    value: PPSA01411
- action: button.press
  target:
    entity_id: button.ps5_close_game
```

The same commands work over MQTT: publish a title id to
`ps5-mqtt/<console id>/set/open_app`, or anything to
`ps5-mqtt/<console id>/set/close_game` or `.../set/refresh_apps`. The state is
on `ps5-mqtt/<console id>/apps`.

## Smart device checks

PS5 MQTT checks each console every `device_check_interval` to see whether it
is on. With `smart_check` enabled, it checks every `idle_interval` instead
while no console is awake. It goes back to the normal interval for
`boost_duration`, starting with an immediate check, when:

- one of the `triggers` fires in Home Assistant,
- Home Assistant sends a wake command, or
- anything is published to `ps5-mqtt/check_now`.

While a console is awake the normal interval always applies, so standby is
noticed quickly.

```yaml
smart_check:
  enabled: true
  idle_interval: 60000 # ms between checks while no console is awake
  boost_duration: 180000 # ms on the normal interval after a trigger
  triggers:
    - entity_id: media_player.living_room_receiver
      attribute: source # optional; leave out to react to the state
      value: PS5 # optional; leave out to react to any change
```

Triggers use the add-on's Home Assistant API access, so Home Assistant does
the watching and the consoles are not checked more often. Outside the add-on
(plain Docker), publish to `ps5-mqtt/check_now` from an automation instead.

The trade-off: a console woken some other way (its controller, with no
trigger) is noticed within `idle_interval` rather than within
`device_check_interval`.

## Example Configuration

```yaml
mqtt: {} # [optional] MQTT connection info

psn_accounts: # [optional] Add PSN accounts to match online activity to your devices
  - username: MyPsnUser
    npsso: "!secret my_npsso" # NPSSO token (expires after two months 😢)
    preferred_ps5: 70C881D600B0 # ID of the PS5 that will be preferred when activity can be matched to multiple PS5's
    preferred_ps4: 60E899D600B0 # ID of the PS4 that will be preferred when activity can be matched to multiple PS4's

ps5:
  power_off: Rest mode # or Turn off
  include_ps4_devices: false # Only enable if you only require awake/standby functionality

advanced:
  logger: "@ha:ps5:*" # Will capture all events logged by PS5-MQTT
  device_check_interval: 5000 # Recommended interval for checking device state
  device_discovery_interval: 60000 # Recommended interval for discovering 'new' devices
  account_check_interval: 5000 # Recommended interval for checking account state (don't go lower than 3000!)
  account_idle_check_interval: 60000 # Interval for checking account state while none of your consoles is awake
```

In this fork `logger`, the intervals, `include_ps4_devices`, `login_passcode`
and `device_discovery_broadcast_address` sit in the `advanced` and `ps5`
groups. Top-level values from older versions are still read.

### `mqtt` _optional_

Optional [MQTT][mqtt-broker] connection information.

If no information was provided the connection information will be acquired automatically.

**If you don't use the default Home Assistant discovery topic (i.e., "homeassistant"), you MUST set the `discovery_topic` to your custom discovery topic as this cannot be acquired automatically.**

```yaml
host: 192.168.0.2 # (ip)address of your mqtt broker
port: "1883" # port of your mqtt broker
user: mqttuser # username used for connecting to your mqtt broker
pass: somepassword # password used for connecting to your mqtt broker
discovery_topic: custom_topic # Home Assistant discovery topic. Must be set if you've changed the discovery topic in Home Assistant. Default: homeassistant
```

### `logger`

For logging the [debug][node-debug] npm module is used. This allows you to filter your log by certain topics.

### `device_check_interval`

Value in miliseconds that lets you change the frequency of scanning for PS5 state changes.

### `device_discovery_interval`

Value in miliseconds that lets you change the frequency of discovering PS5 devices.

### `account_check_interval`

Value in miliseconds that lets you change the frequency of checking the online status of a PSN account.

_Be carefult! the PSN API's have a rate limit of 300 requests per 15 minutes. So don't go lower than 3000ms!_

This interval is used while at least one of your consoles is awake. While none are awake, `account_idle_check_interval` is used instead.

### `account_idle_check_interval`

Value in miliseconds that lets you change the frequency of checking the online status of a PSN account while none of your consoles is awake (default: `60000`).

Account presence is retrieved from PSN's servers, not from your console, so it keeps updating when your console is in rest mode or switched off.

_The rate limit described under `account_check_interval` applies here too, per account._

### `include_ps4_devices` _optional_

If enabled (`true`) the add-on will also discover / allow the registration of Playstation 4 devices.

_NOTE: Playstation 4 devices **will only support Standy/Awake functionality**! If you want more functionality use the [HA integration for PS4][ha-ps4] instead!_

### `psn_account(s)` _optional_, _multiple_

The registered PSN accounts will be used by the application to track online activity and used to make a _best-effort_ match on your device(s).

_NOTE: Without this information, you will not see "playing" status or what game you are playing!_

Follow [these steps][psn-api-auth] to get an NPSSO token. You can copy the below into the config editor in Home Assistant for correct formatting. You can get your PS5 ID from the PS5-MQTT Web UI page.

```yaml
- username: MyPsnUser # only a label, the API will retrieve the actual accountname with the npsso
  npsso: "!secret my_npsso" # token used for authenticating with PSN API's
  preferred_ps5: 70C881D600B0 # ID of the PS5 that will be preferred when activity can be matched to multiple PS5's
  preferred_ps4: 60E899D600B0 # ID of the PS4 that will be preferred when activity can be matched to multiple PS4's
```

_NOTE 1: The add-on does a best effort match to map PSN account activity to a device. This means that if you have multiple devices **and** you use the same account to game on both devices at the same time the add-on will match the activity to only one device._

_NOTE 2: The NPSSO token itself expires after two months, but the add-on only needs it to bootstrap an account. Once authenticated, the underlying PSN access/refresh tokens are persisted to disk (see [`PSN_AUTH_STORE_DIR`](#psn_auth_store_dir-optional) below) and automatically refreshed on every restart, so in practice you should only need to provide a fresh NPSSO the first time, or after the add-on has been powered off for more than ~60 days (long enough for the persisted refresh token to expire). If both the persisted tokens and the configured NPSSO have expired, the add-on logs a clear message asking you to generate a new NPSSO instead of crashing — device discovery and control keep working regardless._

_NOTE 3: You don't have to use a `!secret` for the `npsso` token. But it is highly advised as it's basically a password._

### Account presence entities

For every PSN account in `psn_accounts` the add-on creates a Home Assistant device named `PSN <account>` with three entities (e.g. for `MyPsnUser`):

| Entity                               | Meaning                                                                                         |
| ------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `binary_sensor.psn_mypsnuser_online` | Whether PSN reports the account as online.                                                      |
| `sensor.psn_mypsnuser_last_online`   | Timestamp PSN reports for when the account was last online. Unknown when PSN doesn't supply it. |
| `sensor.psn_mypsnuser_platform`      | Platform the account is currently online on (e.g. `PS5`). Unknown while the account is offline. |

These come from PSN's servers, not from your console, so they are independent of console availability and power state and are polled even when no console is awake (see `account_check_interval` and `account_idle_check_interval`).

- A failed PSN request (network, PSN outage, expired tokens) makes the entities **unavailable**; it never turns the account "off". The last known values return once a poll succeeds again.
- The values are exactly what PSN reports. If the account has set itself to "Appear Offline", or isn't signed in to PSN anywhere (a console in rest mode may not keep its user signed in), PSN reports it as offline.

### `PSN_AUTH_STORE_DIR` _optional_, _advanced_, _environment variable only_

Directory where the persisted PSN OAuth tokens (`psn-auth.json`) are stored between restarts. Not exposed as a `psn_accounts`/add-on config option; set it as an environment variable if you need to override the default.

- On the Home Assistant add-on, this defaults to `/data`, which is private, add-on-specific storage that already survives add-on restarts and updates — no configuration needed.
- Outside of the add-on (plain Docker/standalone), it falls back to `~/.config/ps5-mqtt` if unset. That directory typically lives inside the container's writable layer, so it **will not** survive the container being recreated (e.g. `docker compose up --force-recreate`, image updates). For durable persistence in that setup, point `PSN_AUTH_STORE_DIR` at a volume you already mount, e.g. the same one used for `CREDENTIAL_STORAGE_PATH`:

  ```yaml
  environment:
    - CREDENTIAL_STORAGE_PATH=/config/credentials.json
    - PSN_AUTH_STORE_DIR=/config
  ```

The file is written with `0600` permissions (owner read/write only) and only ever contains token material, never logged in plaintext.

### `device_discovery_broadcast_address` _optional_

IP address the addon will use for UDP broadcasting which is required for device discovery.

By default the addon broadcasts on the global broadcast address as well as the subnet-directed broadcast address of every locally attached network interface, so devices are found even on a non-default-route subnet (e.g. a multihomed host bridged onto both a primary LAN and a secondary VLAN).

Set this option only to override that default and broadcast to a single, explicit address instead.

<!-- LINKS -->

[npsso]: https://ca.account.sony.com/api/v1/ssocookie
[ha-ps4]: https://www.home-assistant.io/integrations/ps4/
[node-debug]: https://github.com/debug-js/debug
[mqtt-broker]: https://www.home-assistant.io/integrations/mqtt/
[psn-api-auth]: https://psn-api.achievements.app/authentication/authenticating-manually#get-started
