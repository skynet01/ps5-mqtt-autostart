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

This is a fork of [FunkeyFlo/ps5-mqtt](https://github.com/FunkeyFlo/ps5-mqtt).
It adds the features below and keeps everything else as upstream has it. All
new options are in the add-on's Configuration tab; see
[the documentation](docs/DOCS.md).

### Open a game or app on wake

When a PS5 wakes, the add-on can open a game or app for you. It waits for the
configured delay, then checks that the console is awake, that no game is
running, and that a chosen port on the PS5 refuses a connection (so an app
that is already running isn't opened twice). It then opens a short Remote Play
session with the console's existing registration and uses
[Reactor](https://gitlab.com/psreactor/core) to go to the Games or Media tab,
start from the first tile and step right until it finds the title.

- Pick the tab from a dropdown and type the title. "Starts with" matching
  lets `WebKit Autoloader` open "WebKit Autoloader v0.8.2" whatever the
  version.
- `go_home_first` presses PS and goes Home first, to start from inside a game.
- A quick console restart counts as a wake, and so does a console first seen
  awake after the add-on has been running for 30 seconds.
- When a launch fails, the add-on log shows the end of Reactor's output, and
  the screen Reactor refused is saved to `/config/ps5-mqtt/screenshots`.
- The running-game check needs a PSN account in `psn_accounts`. The PS5 does
  not report background games itself, and homebrew never shows up, so use the
  port check for homebrew.

Starts-with matching needs a patched Reactor build, made from
`add-ons/common/reactor/title-prefix.patch` by `add-ons/common/reactor/build.sh`
(linux-arm64 only; amd64 keeps the release binary and exact matching). The
change is proposed upstream in
[psreactor/core!1](https://gitlab.com/psreactor/core/-/merge_requests/1).

### Smart device checks

Upstream checks every console every `device_check_interval`, awake or not.
With `smart_check` enabled, the add-on checks every `idle_interval` while no
console is awake. It goes back to the normal interval for a few minutes,
starting with an immediate check, when a Home Assistant trigger fires (for
example a receiver switching to the PS5's input), when Home Assistant sends a
wake, or when anything is published to `ps5-mqtt/check_now`. Home Assistant
watches the triggers, so no extra traffic reaches the consoles. Off by
default.

### Standby fixes

- playactor is killed outright when a power command times out. Upstream's
  shelljs timeout killed only its helper and left playactor running, still
  holding the console's Remote Play session, so every retry failed with
  "Remote is already in use".
- Standby also retries "Remote is already in use", which the console returns
  for up to a minute after it rejects a session, and the retry window now has
  a third, 60-second pause.

### Known issues

- Standby can still hang right after Reactor has used Remote Play. It
  recovers on a later retry or after a console restart.
- The Media tab is tested on a console with PS5Upload Minion and WebKit
  Autoloader. The Games tab uses Reactor's default title position and is
  untested.
- A controller signed in to the same profile can disconnect during the Remote
  Play session.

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
