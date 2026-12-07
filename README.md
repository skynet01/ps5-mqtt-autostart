<div align="center">
    <img src="./add-ons/ps5-mqtt/logo.png" />
    <h1>PS5 MQTT Autoloader</h1>
</div>

Control your PS5 from Home Assistant over MQTT, and have it open a game or app
every time it wakes up.

This is a fork of [FunkeyFlo/ps5-mqtt](https://github.com/FunkeyFlo/ps5-mqtt).
Power control, discovery and PSN presence work the same as upstream. The fork
adds autostart on wake, smarter device checks and a few standby fixes.

![Supports aarch64 Architecture][aarch64-shield]
![Supports amd64 Architecture][amd64-shield]

<img src="docs/images/autostart-settings.png" alt="Open an app on wake settings in the add-on's Configuration tab" width="320" />

## Install

[![Open your Home Assistant instance and show the add add-on repository dialog with this repository URL pre-filled.](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fskynet01%2Fps5-mqtt-autostart)

1. Install an [MQTT broker][mqtt-broker] if you don't have one yet.
2. In Home Assistant, go to **Settings > Apps > App store**, open the menu
   (top right) and pick **Repositories**. Add this URL:

   ```
   https://github.com/skynet01/ps5-mqtt-autostart
   ```

3. Install **PS5 MQTT Autoloader**. Home Assistant builds it on your machine,
   which takes about 5 minutes on a Raspberry Pi.
4. Start it, open its web UI and sign in to each PS5 for Remote Play.
5. In **Configuration**, turn on **Open an app on wake** and set the title.

Running Home Assistant in Docker (Container) instead of Home Assistant OS? See
[docs/DOCKER.md](docs/DOCKER.md).

Entities show up through MQTT discovery, so that needs to be on in Home
Assistant. If you already run upstream PS5 MQTT, stop it first: both talk to
the same consoles.

## How autostart works

- The add-on watches each PS5. When one goes from asleep or off to awake, it
  starts a launch. A quick console restart counts as a wake too.
- It waits for the configured delay, then checks that the console is still
  awake.
- It checks the port you set. If the PS5 accepts a connection there, the app
  is probably already running and the launch stops. It only goes ahead when
  the PS5 refuses the connection.
- With **Skip if a game is running** on, it stops if a game is running.
  This needs a PSN account in `psn_accounts`, since the PS5 doesn't report
  background games and PSN never shows homebrew.
- It opens a short Remote Play session with the console's existing pairing and
  uses [Reactor](https://gitlab.com/psreactor/core) to press buttons on the
  PS5.
- With **Go home first** on, it presses PS and goes to the Home screen, so it
  can start from inside a game.
- It goes up to the Games / Media switch and opens the tab. If the PS5 isn't
  on the home screen, it goes through the control center's Home icon instead.
- It starts on the first tile and steps right, reading each tile's name until
  one matches the title.
- On a match it presses Cross and the session closes. If nothing matches, it
  presses nothing. The log shows what it read, and the last screen it saw is
  saved to `/config/ps5-mqtt/screenshots` (the newest 20 are kept).
- With **Wait after launch** set, it waits that long and checks the port again.
  With **Go to games tab after successful launch** on, an open port sends the PS5 back to the Games
  tab. With **Restart if port is closed** on, a closed port restarts the PS5,
  which counts as a wake, so the launch runs again (at most 2 restarts in 30
  minutes).

## Settings

All settings are in the add-on's **Configuration** tab.

### Open an app on wake (`autostart`)

| Setting                                              | Default         | What it does                                                                                                                                             |
| ---------------------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enabled (`enabled`)                                  | Off             | Turns autostart on or off for every PS5.                                                                                                                 |
| Home tab (`tab`)                                     | Games           | The home screen tab the tile is on: Games or Media.                                                                                                      |
| Game or app title (`title`)                          | Ratchet & Clank | The tile's name as the PS5 shows it, or its start.                                                                                                       |
| Title match (`title_match`)                          | Starts with     | **Starts with** opens the first tile whose name starts with the title, so `My App` matches "My App v1.2.3". **Exact** needs the whole name.              |
| Delay (`delay_seconds`)                              | 0               | Seconds to wait after the wake before checking and launching (0 to 300).                                                                                 |
| Port to check (`probe_port`)                         | 50431           | The launch goes ahead only if the PS5 refuses a connection on this port. Pick a port the app opens while it runs. 0 turns the check off.                 |
| Skip if a game is running (`skip_if_game_running`)   | Off             | Don't launch over a running game. Needs a PSN account in `psn_accounts`.                                                                                 |
| Wait after launch (`verify_seconds`)                 | 0               | Seconds to wait after the launch before the two options below run. 0 turns them off.                                                                     |
| Go to Games tab (`go_to_games`)                      | Off             | After the wait, if the app's port is up, go back to the Games tab.                                                                                       |
| Restart if port is closed (`restart_if_port_closed`) | Off             | After the wait, if the port is still closed, restart the PS5. The restart counts as a wake, so the launch runs again (at most 2 restarts in 30 minutes). |
| Go home first (`go_home_first`)                      | Off             | Press PS and go Home before opening the tab. To launch over a running game, turn this on and the skip setting off.                                       |

### PS5 Status checking (`smart_check`)

Upstream checks every console every `device_check_interval`, awake or not.
This lets the add-on check less often while every console is asleep.

| Setting                           | Default | What it does                                                                                                                                                                                 |
| --------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enabled (`enabled`)               | Off     | Off keeps checking on the normal interval all the time.                                                                                                                                      |
| Idle interval (`idle_interval`)   | 60000   | Milliseconds between checks while no PS5 is awake.                                                                                                                                           |
| Boost duration (`boost_duration`) | 180000  | Milliseconds of normal-interval checks after a trigger.                                                                                                                                      |
| Triggers (`triggers`)             | None    | Home Assistant entities that hint a PS5 is about to be used. Each has an `entity_id`, plus an optional `attribute` and `value`, for example a receiver whose `source` becomes the PS5 input. |

A boost (an immediate check, then the normal interval) also starts when Home
Assistant sends a wake, or when anything is published to `ps5-mqtt/check_now`.
Home Assistant watches the triggers itself, so the consoles get no extra
traffic. A PS5 woken with its controller and no trigger is noticed within the
idle interval.

### PS5 Power Settings (`ps5`)

| Setting                                                  | Default   | What it does                                                                                                                                                                                                             |
| -------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Power off (`power_off`)                                  | Rest mode | What turning the PS5 switch off in Home Assistant does. **Turn off** shuts the console down fully through the Power menu. A fully off PS5 can't be woken over the network, so after that only its PS button turns it on. |
| Include PS4 consoles (`include_ps4_devices`)             | Off       | Also find and control PS4 consoles (power only).                                                                                                                                                                         |
| Login passcode (`login_passcode`)                        | None      | The PS5 profile's sign-in passcode, if it has one. Optional.                                                                                                                                                             |
| Discovery address (`device_discovery_broadcast_address`) | None      | Broadcast or console addresses to search, comma separated. Optional.                                                                                                                                                     |

### Advanced (`advanced`)

The log filter and the device, discovery and account check intervals, in
milliseconds. Upstream keeps these at the top level; this fork groups them so
the settings page stays short. Older top-level values are still read.

MQTT and PSN accounts are optional and work as upstream describes in
[the documentation][ha-docs].

## Other changes from upstream

- Standby kills playactor outright when it times out. Upstream left it running
  and holding the console's Remote Play session, so every retry got "Remote is
  already in use".
- Standby retries "Remote is already in use", which the PS5 returns for up to a
  minute after it rejects a session.
- Starts-with matching uses Reactor v0.1.0 with
  [one patch](add-ons/common/reactor/title-prefix.patch), built for arm64 and
  downloaded during install. On amd64 the add-on uses the official Reactor
  build, which only does exact matching. The patch is proposed upstream in
  [psreactor/core!1](https://gitlab.com/psreactor/core/-/merge_requests/1).
- playactor is pinned to 0.4.1 with the standby login fix applied.

## Known issues

- Standby can hang right after Reactor has used Remote Play. A later retry or a
  console restart clears it.
- The Media tab is tested with homebrew apps. The Games tab isn't tested yet.
- A controller signed in to the same PS5 profile can disconnect during the
  Remote Play session.

## Versions and changelog

Versions end in `-autoloader`. Each release of this fork bumps the patch
number, and the changelog says which upstream release it is based on. The
first fork release is `1.9.4-autoloader`, based on upstream 1.9.3.

See [CHANGELOG.md](add-ons/ps5-mqtt/CHANGELOG.md). Home Assistant shows it in
the add-on's update dialog too.

## Using the add-on with Home Assistant Core (`Docker`)

This bit of [documentation][docker-docs] should get you on your way! 😻

## FAQ

### The log is showing 403 errors when I try to turn my ps5 on or off!

Double check that you've enabled all required remote play features [as described in the remote play documentation][ps5-rp].

### Can devices be powered on/off from/to other modes than rest mode?

**No.** The underlying remote play protocol from sony does not support this.

### Why does this add-on only support Awake/Standby on Playstation 4?

There already is a great [Home Assistant integration][ha-ps4] that supports more functionality for PS4 devices like starting games. However, users have reported that this add-on detects Awake/Standby changes faster than the existing integration. So if you want you can use this add-on next to the existing integration or instead of it, if you are only interested in Standby/Awake.

## Thanks & credits

PS5 MQTT was created and is maintained by [FunkeyFlo][ff-user], with ongoing development contributions from [andrew-codes][ac-user]. 🙏

The initial MQTT implementation for tracking device power was based on the work done by [andrew-codes][ac-user] and can be found in [this repository][ac-repo].

<!-- links -->

[aarch64-shield]: https://img.shields.io/badge/aarch64-yes-green.svg
[amd64-shield]: https://img.shields.io/badge/amd64-yes-green.svg
[credentials-ui]: https://community.home-assistant.io/t/ps5-mqtt-control-playstation-5-devices-using-mqtt/441141#impressions-1
[discord]: https://discord.gg/BnmvYHvz5N
[docker-docs]: ./docs/DOCKER.md
[ha-docs]: ./docs/DOCS.md
[ff-user]: https://github.com/FunkeyFlo
[ac-repo]: https://github.com/andrew-codes/home-automation
[ac-user]: https://github.com/andrew-codes
[matt8707-dash]: https://community.home-assistant.io/t/a-different-take-on-designing-a-lovelace-ui/162594
[mqtt-broker]: https://www.home-assistant.io/docs/mqtt/broker/
[ha-ps4]: https://www.home-assistant.io/integrations/ps4/
[ps5-rp]: https://remoteplay.dl.playstation.net/remoteplay/lang/en/ps5_mobile.html#section3
[1.0.0]: https://github.com/FunkeyFlo/ps5-mqtt/releases/tag/v1.0.0
