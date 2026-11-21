<div align="center">
    <img src="./add-ons/ps5-mqtt/logo.png" />
    <br>
    <br>
    <div style="display: flex;">
        <a href="https://github.com/FunkeyFlo/ps5-mqtt/releases">
            <img src="https://img.shields.io/github/release/FunkeyFlo/ps5-mqtt.svg">
        </a>
        <a href="https://github.com/sponsors/FunkeyFlo">
            <img src="https://img.shields.io/github/sponsors/FunkeyFlo?logo=githubsponsors&label=FunkeyFlo">
        </a>
        <a href="https://github.com/sponsors/andrew-codes">
            <img src="https://img.shields.io/github/sponsors/andrew-codes?logo=githubsponsors&label=andrew-codes">
        </a>
        <a href="#">
            <img src="https://img.shields.io/maintenance/yes/2026.svg">
        </a>
        <a href="https://github.com/FunkeyFlo/ps5-mqtt/LICENSE.md">
            <img src="https://img.shields.io/github/license/hassio-addons/addon-ssh.svg">
        </a>
    </div>
    <h1>PS5 MQTT</h1>
</div>

Integrate your Sony Playstation 5 devices with Home Assistant using MQTT.

## About this fork

This fork of [FunkeyFlo/ps5-mqtt](https://github.com/FunkeyFlo/ps5-mqtt) opens
a game or app on the PS5 when the console wakes up. Everything else works the
same as upstream.

Each PS5 gets an **Open PS5Upload Minion on wake** switch under Configuration.
When it's on and the console wakes, the add-on:

1. Waits for the configured delay.
2. Checks that the console is awake and that no game is running. Background
   games are only visible through PSN presence, which needs a PSN account in the
   add-on.
3. Tries to connect to a port on the PS5 (50431 by default). It goes on only if
   the PS5 refuses the connection, so an app that's already running isn't
   opened twice. This also catches homebrew like PS5Upload Minion, which PSN
   doesn't see.
4. Opens a short Remote Play session with the console's existing registration
   and uses [Reactor](https://gitlab.com/psreactor/core) to go to the Games or
   Media tab and select the tile by name. With `go_home_first` on, it presses PS
   and goes to the Home screen first, so it can start from inside a game.

Pick the tab from a dropdown and set the title, delay, port and game options in
the add-on's `autostart` options. The title can match the whole tile name or
just its start, so `Ratchet & Clank` opens Ratchet & Clank: Rift Apart, the
default. See [the documentation](docs/DOCS.md) for the options.

Starts-with matching needs a patched Reactor build, made from
`add-ons/common/reactor/title-prefix.patch` by `add-ons/common/reactor/build.sh`
(linux-arm64). The same change is proposed upstream.

The Media path has been tested on a console with PS5Upload Minion. The Games
path uses Reactor's default title position and hasn't been tested yet. A
controller signed in to the same profile can disconnect during the Remote Play
session.

## Features

The following features have been implemented or are planned for future implementation.

| Feature                                            | Implemented |
| -------------------------------------------------- | ----------- |
| Power; Wake/Standby (rest mode)                    | ✔           |
| Discover Playstation 5 devices on local network    | ✔           |
| [Web UI for acquiring credentials][credentials-ui] | ✔           |
| Match [PSN account activity][1.0.0] to device      | ✔           |

## Installation

1. Install an [MQTT broker][mqtt-broker], if you haven't already.
2. Add the repository to Home Assistant using the repository's url or by pressing the _add-repostory_ button above.
3. Install the PS5 MQTT add-on. **Not the edge version!**.
4. Configure the add-on as described in the [documentation][ha-docs].
5. Start the add-on.
6. Use the web-ui to authenticate with each PlayStation device.

The MQTT entities will be created automatically when a new device is discovered on your network.

_Note: this does require MQTT auto-discovery to be enabled._

## Using the add-on with Home Assistant Core (`Docker`)

This bit of [documentation][docker-docs] should get you on your way! 😻

## Support the project!

If you enjoy the project, please consider sponsoring further development! 💕

## FAQ

### The log is showing 403 errors when I try to turn my ps5 on or off!

Double check that you've enabled all required remote play features [as described in the remote play documentation][ps5-rp].

### Can devices be powered on/off from/to other modes than rest mode?

**No.** The underlying remote play protocol from sony does not support this.

### Why does this add-on only support Awake/Standby on Playstation 4?

There already is a great [Home Assistant integration][ha-ps4] that supports more functionality for PS4 devices like starting games. However, users have reported that this add-on detects Awake/Standby changes faster than the existing integration. So if you want you can use this add-on next to the existing integration or instead of it, if you are only interested in Standby/Awake.

## Thanks & Credits

This project was created and is maintained by [FunkeyFlo][ff-user], with ongoing development contributions from [andrew-codes][ac-user]. 🙏

The initial MQTT implementation for tracking device power was based on the work done by [andrew-codes][ac-user] and can be found in [this repository][ac-repo].

<!-- links -->

[aarch64-shield]: https://img.shields.io/badge/aarch64-yes-green.svg
[amd64-shield]: https://img.shields.io/badge/amd64-yes-green.svg
[credentials-ui]: https://community.home-assistant.io/t/ps5-mqtt-control-playstation-5-devices-using-mqtt/441141#impressions-1
[discord]: https://discord.gg/BnmvYHvz5N
[docker-docs]: ./docs/DOCKER.md
[ha-docs]: ./add-ons/ps5-mqtt/DOCS.md
[ff-user]: https://github.com/FunkeyFlo
[ac-repo]: https://github.com/andrew-codes/home-automation
[ac-user]: https://github.com/andrew-codes
[matt8707-dash]: https://community.home-assistant.io/t/a-different-take-on-designing-a-lovelace-ui/162594
[mqtt-broker]: https://www.home-assistant.io/docs/mqtt/broker/
[ha-ps4]: https://www.home-assistant.io/integrations/ps4/
[ps5-rp]: https://remoteplay.dl.playstation.net/remoteplay/lang/en/ps5_mobile.html#section3
[1.0.0]: https://github.com/FunkeyFlo/ps5-mqtt/releases/tag/v1.0.0
