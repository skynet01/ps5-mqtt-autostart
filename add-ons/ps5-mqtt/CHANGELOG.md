# Changelog

Versions of this fork end in `-autoloader`. Each release bumps the patch
number and names the upstream release it is based on.

## 1.10.1-autoloader - 2026-12-29

Based on upstream PS5 MQTT [1.9.14](https://github.com/FunkeyFlo/ps5-mqtt/releases/tag/v1.9.14).

- The add-on image no longer includes compilers, git and Python, so it takes
  less time and space to install.
- A message other than `AWAKE` or `STANDBY` on a PS5's `set/power` topic is
  now noted in the log. It was already ignored.

## 1.10.0-autoloader - 2026-12-29

Based on upstream PS5 MQTT [1.9.13](https://github.com/FunkeyFlo/ps5-mqtt/releases/tag/v1.9.13).

- Running app, Close game and Open app for jailbroken PS5s (`apps_helper`,
  off by default): a Running app sensor with the running apps as attributes,
  a Close game button and an Open app text that takes a title id. The add-on
  sends the PS5 a small helper payload when they are used, through its ELF
  loader (port 9021) or through Payload Manager, which WebKit Autoloader
  starts. Nothing stays on the PS5: the helper exits a minute after its last
  request. It only answers requests with the token the add-on gave it. Its
  source is in `ps5-helper/`. Thanks to @bornaradusin.
- Autostart uses one Remote Play connection from the launch to the Games tab.
  It used to connect twice, and the PS5 showed a notification each time.
- With `power_off: Turn off`, a Rest mode button per PS5 puts it in rest mode
  instead of shutting it down.

## 1.9.14-autoloader - 2026-12-27

Based on upstream PS5 MQTT [1.9.13](https://github.com/FunkeyFlo/ps5-mqtt/releases/tag/v1.9.13).

### Fixed

- Autostart walked past PS5Upload Minion and said it wasn't there, with both
  Starts with and Exact. The screen reader sees "PS5" as "PSS" on the small
  tile label, so other names with "PS5" in them could fail too. Netflix had a
  similar problem.
- When no tile matches, the log now lists every title that was read, so you
  can compare them with your setting.
- The add-on no longer writes the MQTT password and PSN tokens to its log when
  the logger option is empty or the options file is invalid.

### From upstream

- Console checks no longer start Playactor for every poll or block the add-on
  while a PS5 is offline.
- Retry standby when the PS5 refuses or drops the connection.
- Keep publishing the console's status after a second power command.

## 1.9.13-autoloader - 2026-12-22

Based on upstream PS5 MQTT 1.9.8.

- Update the add-on and Docker image to Node.js 26.15.1 and Alpine 3.24.
- Include upstream dependency fixes from 1.9.7 and 1.9.8.

## 1.9.12-autoloader - 2026-12-16

Based on upstream PS5 MQTT [1.9.6](https://github.com/FunkeyFlo/ps5-mqtt/releases/tag/v1.9.6).

Upstream fixed retries when a PS5 refuses to enter rest mode. The Autoloader
add-on and Docker image already use Playactor 0.4.1 with the standby patch.
New tests check that both builds keep that version and apply the patch.

## 1.9.11-autoloader - 2026-12-15

Based on upstream PS5 MQTT 1.9.5. Includes the local 1.9.10 fixes below.

- Retry Remote Play while the PS5 wakes. After two missed home screen
  checks, try the menu. Thanks to @bornaradusin for [#3](https://github.com/skynet01/ps5-mqtt-autostart/pull/3).
- Cancel retries if the wake expires, autostart turns off or a game needs
  to be left alone. Never retry after pressing Cross.
- Log the autostart setting at startup and explain retries in the add-on log.

## 1.9.10-autoloader - Local build

Based on upstream PS5 MQTT 1.9.5.

- Cancel stale launch checks after a new wake. Skip delayed restarts and menu
  actions when the console reports a game in progress.
- Keep polling after invalid power commands or failed MQTT updates. Retry the
  latest device state when the broker reconnects.
- Release sockets after pairing timeouts and save registrations one at a time.
- Share overlapping discovery scans. Background scans run at least 5.5 seconds apart.

## 1.9.9-autoloader - 2026-12-13

Based on upstream PS5 MQTT 1.9.5.

- Pair a PS5 offline with a Base64 account ID and Remote Play PIN (#2).
- Retry once if the Remote Play stream times out waiting for a Takion init ACK.
- Update console addresses on rediscovery and clean up stalled power commands.

## 1.9.8-autoloader - 2026-12-08

Based on upstream PS5 MQTT 1.9.3.

### Fixed

- On amd64 every launch failed with "unknown field title_match": amd64 used
  the official Reactor build, which doesn't support "Starts with". amd64 now
  gets the patched build too (built by GitHub Actions), so Starts with works
  on both architectures.
- If an image ever lacks the patched Reactor, the add-on falls back to exact
  matching and logs a warning instead of failing every launch.

## 1.9.7-autoloader - 2026-12-07

Based on upstream PS5 MQTT 1.9.3.

### Added

- Docker support for Home Assistant Container setups: `docker/Dockerfile`
  builds a standalone image straight from GitHub, with the fork's settings in
  `config/options.json`. See [docs/DOCKER.md](../../docs/DOCKER.md).
- PS5 Status checking triggers work outside the add-on with
  `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN`.

## 1.9.6-autoloader - 2026-12-07

Based on upstream PS5 MQTT 1.9.3.

### Changed

- The after-launch actions are separate, optional switches: **Go to games
  tab after successful launch** (`go_to_games`) and **Restart if port is closed**
  (`restart_if_port_closed`), both off by default. **Wait after launch**
  (`verify_seconds`) sets the wait before they run. In 1.9.5 a wait above 0
  turned both on.
- Clearer descriptions for Power off and Triggers, with examples.
- Shorter settings page: Power off, PS4 consoles, login passcode and the
  discovery address are in a **PS5 Power Settings** group; Smart device checks
  is renamed **PS5 Status checking**; the log filter and check
  intervals are in **Advanced**. Optional groups say so in their names. After
  updating, set any non-default intervals again under Advanced.

## 1.9.5-autoloader - 2026-12-07

Based on upstream PS5 MQTT 1.9.3.

### Added

- Power off (`power_off`): turning the switch off can shut the PS5 down fully
  instead of putting it in rest mode. A fully off PS5 can't be woken over the
  network.
- Verify after launch (`verify_seconds`): wait, then check the port again.
  Open goes to the Games tab; refused restarts the PS5 so the launch runs
  again, at most 2 restarts in 30 minutes.

### Changed

- Faster launches (about 9 s from wake to click instead of 21 s): the add-on
  picks the Games or Media tab straight from the home screen and only falls
  back to Reactor's control-center route when the tab switch isn't there.
  The first press comes 0.5 s after Remote Play connects (was 2 s), and a
  title match is confirmed in 0.3 s (was 0.8 s).
- After a successful verify the PS5 goes to the Games tab.
- If the PS5 ends Remote Play before anything is clicked (it can right after
  a cold boot), the launch tries once more 5 s later.
- Smart-check boosts show in the log (`@ha:ps5:smart-check`).
- Smart checks no longer wait the idle interval right after start-up, before
  discovery has found the consoles; a PS5 restart in that first minute was
  missed.

## 1.9.4-autoloader - 2026-12-05

First release of PS5 MQTT Autoloader, based on upstream PS5 MQTT 1.9.3.

### Added

- Open a game or app on wake: Games or Media tab, title with "Starts with" or
  "Exact" matching, delay, a port check so a running app isn't opened twice,
  an optional running-game check and an optional "go home first" step.
- A quick console restart counts as a wake, and so does a console first seen
  awake 30 seconds or more after the add-on starts.
- Failed launches log what Reactor read and save the last screen to
  `/config/ps5-mqtt/screenshots`.
- Smart device checks: a slower idle interval while every console is asleep,
  boosted by Home Assistant triggers, wake commands or `ps5-mqtt/check_now`.
- Home Assistant builds the add-on locally from this repository.

### Fixed

- Standby kills playactor when it times out, so a hung attempt no longer holds
  the console's Remote Play session.
- Standby retries "Remote is already in use" with a longer final pause.

### Changed

- playactor is pinned to 0.4.1 with the standby login fix.

## Upstream PS5 MQTT releases

### 1.9.3 - 2026-11-16

- fix(server): let playactor wake time out on its own @piotr-dziubecki (#711)
- fix(server): retry standby when playactor is killed by the timeout @andrew-codes (#713)

### 1.9.2 - 2026-11-15

- fix(server): reap orphaned playactor checks in the standalone image @piotr-dziubecki (#710)

### 1.9.0 - 2026-11-10

- feat(server): publish PSN account online status, last online and platform @andrew-codes (#705)
- fix(server): keep PSN presence when game title fields are missing @andrew-codes (#707)
- fix(server): retry PS5 standby on control session 403 and recheck after unconfirmed wake @andrew-codes (#706)

### 1.8.2 - 2026-11-10

- fix(server): use takeEvery for per-device sagas and support comma-separated discovery targets @nertwork (#704)

### 1.8.1 - 2026-11-04

- fix: resolve high and critical dependabot alerts in lockfile @andrew-codes (#700)

### 1.8.0 - 2026-10-31

- fix: bump Node.js to patched 24.22.1 and pin patched floor in images @andrew-codes (#698)

### ⬆️ Dependency updates

- chore(deps): bump body-parser from 2.3.0 to 2.4.0 @[dependabot[bot]](https://github.com/apps/dependabot) (#697)
- chore(deps): bump handlebars from 4.7.9 to 4.7.10 @[dependabot[bot]](https://github.com/apps/dependabot) (#694)
- chore(deps): bump proxy-addr from 2.0.7 to 2.0.8 @[dependabot[bot]](https://github.com/apps/dependabot) (#690)
- Bump ip-address from 10.4.0 to 10.7.2 @[dependabot[bot]](https://github.com/apps/dependabot) (#686)
- Bump browserslist from 4.28.2 to 4.28.8 @[dependabot[bot]](https://github.com/apps/dependabot) (#677)

### 1.7.5 - 2026-10-16

- fix(server): stop discovery stacking message listeners on the shared UDP socket @andrew-codes (#693)

### 1.7.4 - 2026-10-08

- fix: update GitHub link in header to point to the correct repository @ShanuDey (#688)

### 1.7.3 - 2026-09-29

- fix(server): exit cleanly on SIGTERM so stopping the add-on is not reported as an error @andrew-codes (#687)

### 1.7.2 - 2026-09-27

- fix(playactor): reach every attached subnet during PS5 discovery @andrew-codes (#683)

### 1.7.0 - 2026-08-17

- Fix power off (standby) reliability by detecting playactor timeout-kills @andrew-codes (#676)

### ⬆️ Dependency updates

- Bump tar from 7.5.20 to 7.5.22 @[dependabot[bot]](https://github.com/apps/dependabot) (#671)
- Bump ip-address from 10.2.0 to 10.4.0 @[dependabot[bot]](https://github.com/apps/dependabot) (#672)

### 1.6.0 - 2026-07-23

- improved e2e release confidence @andrew-codes (#667)
- feat(server): persist PSN OAuth tokens to disk so NPSSO only needs renewing after long downtime @wizardmelon (#665)

### ⬆️ Dependency updates

- Bump tar from 7.5.16 to 7.5.20 @[dependabot[bot]](https://github.com/apps/dependabot) (#668)
- Bump brace-expansion from 1.1.15 to 1.1.16 @[dependabot[bot]](https://github.com/apps/dependabot) (#666)

### 1.5.0 - 2026-07-20

- chore: better logging around missing configuration @andrew-codes (#653)
- chore(ci): unify HA add-on image name, drop PR tags for it @andrew-codes (#654)
- feat: add optional login_passcode for passcode-protected profiles @bayan9 (#663)

### ⬆️ Dependency updates

- chore: security dependencies' updates @andrew-codes (#655)

### 1.4.1 - 2026-07-14

- fix: removal of intermediate packages @andrew-codes (#650)
- chore(ci): GH release is the trigger for a release @andrew-codes (#651)

### 🐛 Bug fixes

- Modernize toolchain, restructure build/packaging, and overhaul CI/CD @andrew-codes (#640)

### 🧰 Maintenance

- fix: PR autolabeler using an invalid release-drafter input @andrew-codes (#649)

### 1.4.0 - 2024-08-06

### What’s changed

- Add MQTT discovery_topic option @RobertD502 (#419)
- Add descriptive error when device cannot be detected @RobertD502 (#419)
- Add a startup script for docker (standalone) startup. This removes the need for creating your own `run.sh` file.
- Simplify docker docs @GAS85 (#413) & @mvgilpatrick (#428)

### ⬆️ Dependency updates

- Bump @types/lodash from 4.14.191 to 4.17.7 in /ps5-mqtt @dependabot (#432)
- Bump esbuild from 0.15.11 to 0.23.0 in /ps5-mqtt @dependabot (#430)
- Bump grommet from 2.27.0 to 2.39.0 in /ps5-mqtt @dependabot (#429)
- Bump @reduxjs/toolkit from 1.9.5 to 2.2.6 in /ps5-mqtt @dependabot (#425)

### 1.3.3 - 2024-02-07

### What’s changed

- ci: Use GITHUB_OUTPUT envvar instead of set-output command @arunsathiya (#358)
- Change naming for MQTT entities @alams154 (#287)

### 1.3.1 - 2022-12-13

### What’s changed

### 🐛 Bug fixes

- fix activity tracking @FunkeyFlo (#154)

### ⬆️ Dependency updates

- Bump psn-api from 2.8.0 to 2.8.2 in /ps5-mqtt @FunkeyFlo (#154)

### 1.3.0 - 2022-11-26

### What’s changed

- small docs changes for psn_accounts @hdsheena (#136)

### 🚨 New functionality

#### VLAN support @FunkeyFlo (#140)

The new option `device_discovery_broadcast_address` allows you to manually set the [broadcast address](https://en.wikipedia.org/wiki/Broadcast_address) the addon will use to discover devices.

### ⬆️ Dependency updates

- Bump @types/node from 18.8.5 to 18.11.0 in /ps5-mqtt @dependabot (#114)
- Bump jest and @types/jest in /ps5-mqtt @dependabot (#118)
- Bump @typescript-eslint/eslint-plugin from 5.40.1 to 5.41.0 in /ps5-mqtt @dependabot (#120)
- Bump @jest/globals from 29.2.0 to 29.2.2 in /ps5-mqtt @dependabot (#116)
- Bump @types/react from 18.0.21 to 18.0.22 in /ps5-mqtt @dependabot (#117)
- Bump @types/react-dom from 18.0.6 to 18.0.8 in /ps5-mqtt @dependabot (#123)
- Bump @types/react from 18.0.22 to 18.0.24 in /ps5-mqtt @dependabot (#127)

### 1.2.2 - 2022-10-18

### What’s changed

### 🐛 Bug Fixes

- Activity sensor working again thanks to the lovely folks @ [psn-api](https://github.com/achievements-app/psn-api)

### 1.2.1 - 2022-10-18

### What’s changed

### 🐛 Bug Fixes

- Fixed psn api failure causing fatal error

### 1.2.0 - 2022-10-16

### What’s changed

- Fix include_ps4_devices flag being ignored @FunkeyFlo (#111)
- Added "preferred" devices @FunkeyFlo (#106)
- Fix wrong urls in addon config @chpego (#97)

### 🚨 New functionality

#### "preferred" devices (#106)

Users can now specify the preferred console per account. This is useful when, for example, you have multiple PSN users in your home and multiple PS4's or multiple PS5's. This new option lets you define a preferred device per account.

```yaml
- username: MyPsnUser
  npsso: "!secret my_npsso"
  preferred_ps5: 70C881D600B0 # ID of the PS5 that will be preferred when activity can be matched to multiple PS5's
  preferred_ps4: 60E899D600B0 # ID of the PS4 that will be preferred when activity can be matched to multiple PS4's
```

You can find the ID of your PlayStation device by:

1. Using the Web-UI <br> ![image](https://user-images.githubusercontent.com/4623715/196047737-1eac0ce1-574c-4998-9d6f-949a24080910.png)
2. Examining the MQTT topic <br> ![image](https://user-images.githubusercontent.com/4623715/196047663-a855bf66-840c-444e-9719-66f9878a97e6.png)

### ⬆️ Dependency updates

- Bump grommet from 2.25.3 to 2.26.0 in /ps5-mqtt @dependabot (#87)
- Bump body-parser from 1.20.0 to 1.20.1 in /ps5-mqtt @dependabot (#101)

### 1.1.0 - 2022-09-15

### What's changed?

- Docker users can now use a `json` file to configure the add-on as well.

### 🐛 Bug fixes

- Start-up error when using more than one PSN account @FunkeyFlo (#68)
- docker env "PSN_ACCOUNTS" mandatory @FunkeyFlo (#69)

### ⬆️ Dependency updates

- Bump @reduxjs/toolkit from 1.8.3 to 1.8.5 in /ps5-mqtt @dependabot (#48)
- Bump redux-saga from 1.1.3 to 1.2.1 in /ps5-mqtt @dependabot (#50)
- Bump grommet-icons from 4.7.0 to 4.8.0 in /ps5-mqtt @dependabot (#60)
- Bump async-mqtt from 2.6.2 to 2.6.3 in /ps5-mqtt @dependabot (#65)
- Bump grommet from 2.25.1 to 2.25.3 in /ps5-mqtt @dependabot (#66)
- and much more...

### 1.0.1 - 2022-08-19

### What’s changed

#### 🐛 Bug fixes

- Fix PS4 title activity not being matched to PS5 devices @FunkeyFlo (#29)

### 1.0.0 - 2022-08-11

### What’s changed

### 🚨 New functionality

Matching PSN account activity to consoles is now supported.

The add-on will create a new `sensor.my_playstation_activity` sensor that tells you which app/game is being used on the console! Both entities, `activity` and `power`, will now include the following attributes:

| Attribute                 | Description                                                                |
| ------------------------- | -------------------------------------------------------------------------- |
| `Players`                 | A list of players active on the device                                     |
| `Activity` / sensor.state | `idle`, `playing` or `none`; indicating the kind of activity on the device |
| `Title Name`              | A user-friendly name of the Playstation App / Game currently in use.       |
| `Title Image`             | A `url` referring to the official box-art.                                 |
| `Title ID`                | unique code for the Playstation App / Game currently in use.               |

Take a look at the [documentation](https://github.com/FunkeyFlo/ps5-mqtt/blob/main/add-ons/ps5-mqtt-edge/DOCS.md#psn_accounts-optional-multiple) to see how to configure the add on for tracking PSN accounts and how to acquire the required information.

#### Examples

![image](https://user-images.githubusercontent.com/4623715/184224674-97c167f6-44bc-463a-a573-3a47b5eaefc8.png)
![image](https://user-images.githubusercontent.com/4623715/184225211-9be41ffc-7a19-4ab1-9242-7eac7053285d.png)

⚠ The MQTT implementation saw some changes that might cause you to have duplicate `power` entities in HA after upgrading. ⚠

- The advised upgrade path is to remove your old devices from Home Assistant and let the add-on rediscover them for you.
- Alternatively remove the old `power` entity and rename the _new_ `power` entity (which will probably be called something like `switch.my_ps5_power_2`) to your old entity's name.

### 🚀 Enhancements

- Psn-presence @FunkeyFlo (#26)

### 📚 Documentation

- Update HA Core Docs @matt8707 (#24)
- Add HA Core Docs @FunkeyFlo (#23)
- Psn-presence @FunkeyFlo (#26)

### 0.7.1 - 2022-08-04

### What’s changed

- 💪 #22: PS4 devices were _unintentionally_ being discovered as [@bryeartem](https://github.com/bryeartem) correctly pointed out. He also mentioned that, in his case, the add-on detects state changes in the PS4 quicker than the HA integration. So instead of 'fixing' the issue I decided to add an extra option (`include_ps4_devices`) to the config. Turning the option on will discover PS4 devices as well as PS5's. The option is disabled by default.

### 0.7.0 - 2022-08-03

### What’s changed

- 🔧 #21: fixed failing device state checks when PS5 name contained **non**-alphanumeric or '-' and '\_' characters.
- 🔐 improved add-on security (rating) by adding ingress support.
- 💔 removed `ps5_credentials` option from add-on configuration.

### 0.6.4 - 2022-07-30

### What’s changed

- client improvements @FunkeyFlo (#19)
- - added dark/light theme option to client UI 🌗
-
-
-
-
-
-
-
-
-
-
- - (hopefully) cleared up some of the confusion people were having with the authentication steps by changing the walkthrough text that's displayed in the Authorization dialog.
-
-
-
-
-
-
-
-
-
-
-

### 0.6.3

- Switched to images instead of locally built Dockerfiles [#3](https://github.com/FunkeyFlo/ps5-mqtt/issues/3).

### **⚠ IMPORTANT FOR USERS UPGRADING FROM `v0.6.2` ⚠**

Because the add-on switched from locally built Dockerfiles to pre-built images you _have_ to **uninstall** and **re-install** the add-on to upgrade! ⚠ Be sure to backup your configuration first because Home Assistant _will not_ save it for you!

### 0.6.2

- Added a Web UI to acquire credentials through the Add-on itself.
- Credentials file will now be written to the file `/config/ps5-mqtt/credentials.json`.
- ⚠ **Deprecation Warning**
- - The `ps5_credentials` option is deprecated and will be removed with the next _[minor](https://semver.org/)_ release. Check the [docs](/ps5-mqtt/DOCS.md) for migration options.
-
-
-
-
-
-
-
-
-
-
-

### 0.5.2

- Fixed issue where MQTT traffic could cause a loop, starving the MQTT broker.

### 0.5.0

- Changed MQTT implementation to...
- - ...reduce amount of messages being sent.
-
-
-
-
-
-
-
-
-
-
- - ...avoid entities being unavailable after home assistant restart. ([#5](https://github.com/FunkeyFlo/ps5-mqtt/issues/5))
-
-
-
-
-
-
-
-
-
-
-
- Re-implemented device discovery
- - Added `device_discovery_interval` option to change the frequency of discovering PS5 devices.
-
-
-
-
-
-
-
-
-
-
- - Optimizations for discovered devices.
-
-
-
-
-
-
-
-
-
-
-
- Various minor tweaks and improvements.

### 0.4.4

- Changed config to ensure mqtt is ready before service starts.

### 0.4.3

- Changed device discovery to only run once during startup to reduce CPU usage. To discover new devices you will have to restart the add-on.
- Added `device_check_interval` option to change the frequency of checking the PS5's status.
- Reduced the frequency of mqtt updates by only sending an update when device state actually changed.
- Added a delay between device registration in Home Assistant and sending the first availability update to solve [issue](https://github.com/FunkeyFlo/ps5-mqtt/issues/1) where after discovery the power entity would remain unavailable.
