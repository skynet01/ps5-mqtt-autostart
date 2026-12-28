// Connects the PS5 helper (./ps5-helper.ts) to MQTT and Home Assistant: the
// entities of each PS5, the commands they send, and the running-app state.
import type MQTT from "async-mqtt"
import createDebugger from "debug"

import type { Device } from "./redux/types"
import {
  appsState,
  appsTopic,
  helperEntities,
  reportedApp,
  type AppsState,
  type HelperList,
  type Ps5Helper,
} from "./ps5-helper"
import { publishRetained } from "./util/publish-retained"

const debug = createDebugger("@ha:ps5:helper")

export const APP_COMMANDS = ["close_game", "refresh_apps", "open_app"]

export interface Ps5AppsOptions {
  mqtt: MQTT.AsyncClient
  discoveryTopic: string
  // undefined: the option is off, so the entities are removed.
  helper: Ps5Helper | undefined
  logError: (message: string) => void
}

// "gone": the console doesn't answer, so its entities are unavailable.
type Power = "on" | "off" | "gone"

const powerOf = (device: Device): Power =>
  device.status === "STANDBY"
    ? "off"
    : device.status === "AWAKE" && device.available !== false
      ? "on"
      : "gone"

const NOTHING: AppsState = { state: "none", title_id: null, apps: [] }
const UNKNOWN: AppsState = { state: null, title_id: null, apps: [] }

const sameApp = (a: AppsState | undefined, b: AppsState | undefined) =>
  a?.title_id && b?.title_id ? a.title_id === b.title_id : a?.state === b?.state

const sameReport = (a: AppsState | undefined, b: AppsState | undefined) =>
  a?.title_id === b?.title_id && a?.state === b?.state

export function createPs5Apps({
  mqtt,
  discoveryTopic,
  helper,
  logError,
}: Ps5AppsOptions) {
  // What each console's last update said, and what its sensor shows.
  interface Seen {
    power: Power
    reported?: AppsState
    shown?: AppsState
    // Counts the changes above: a helper reply from before one is out of date.
    changes: number
  }
  const known = new Map<string, Seen>()

  const publish = (device: Device, state: AppsState) => {
    const seen = known.get(device.id)
    if (seen) seen.shown = state
    publishRetained(mqtt, appsTopic(device), JSON.stringify(state))
  }

  function checkAwake(device: Device) {
    if ((known.get(device.id)?.power ?? powerOf(device)) !== "on")
      throw new Error("skipped, the PS5 isn't awake")
  }

  async function refresh(device: Device) {
    if (!helper) return
    let changes = known.get(device.id)?.changes
    // Runs right before the request goes out, maybe after waiting for another
    // command: only a change after that makes the reply out of date.
    const check = () => {
      checkAwake(device)
      changes = known.get(device.id)?.changes
    }
    const reply = await helper.list(device.address.address, check)
    if (!reply.ok) throw new Error(reply.error ?? "the helper failed")
    // The status check saw a change meanwhile: the reply may be from before it.
    if (known.get(device.id)?.changes !== changes) return
    const state = appsState(reply as unknown as HelperList)
    debug("%s runs %s", device.name, state.state)
    publish(device, state)
  }

  // Called with every device list the store produces.
  function observe(devices: Device[]) {
    for (const device of devices) {
      if (device.type !== "PS5") continue
      const before = known.get(device.id)
      if (before === undefined) {
        for (const [topic, config] of helperEntities(discoveryTopic, device))
          publishRetained(mqtt, topic, helper ? JSON.stringify(config) : "")
      }
      const power = powerOf(device)
      const reported = power === "on" ? reportedApp(device) : undefined
      const changed =
        power !== before?.power || !sameReport(reported, before.reported)
      known.set(device.id, {
        power,
        reported,
        shown: before?.shown,
        changes: (before?.changes ?? 0) + (changed ? 1 : 0),
      })
      if (helper) showRunning(device, before, power, reported)
    }
  }

  // Keeps the sensor right between helper commands, from the status checks
  // the add-on makes anyway: nothing more is sent to the console.
  function showRunning(
    device: Device,
    before: Seen | undefined,
    power: Power,
    reported: AppsState | undefined,
  ) {
    if (power !== before?.power) {
      // Nothing runs in rest mode. After waking, or when the console is back
      // or the add-on has just started, what ran before says nothing.
      publish(device, power === "off" ? NOTHING : (reported ?? UNKNOWN))
      return
    }
    if (sameReport(reported, before.reported)) return
    if (reported) {
      const { shown } = before
      if (!shown || !sameApp(reported, shown)) publish(device, reported)
      // The same app, now with the name or title id that was missing.
      else if (
        (!shown.title_id && reported.title_id) ||
        (shown.state === shown.title_id && reported.state !== shown.state)
      )
        publish(device, {
          ...reported,
          // The helper's reply also lists the other apps: keep those.
          apps: [
            ...reported.apps,
            ...shown.apps.filter((app) => app.title_id !== reported.title_id),
          ],
        })
    } else if (sameApp(before.reported, before.shown)) {
      // Closed, or only in the background: the status reply doesn't say.
      publish(device, UNKNOWN)
    }
  }

  async function handle(device: Device, command: string, data: string) {
    if (!helper || device.type !== "PS5") return
    const host = device.address.address
    const failed = (message: string) =>
      logError(`PS5 helper on ${device.name} (${command}): ${message}`)
    const check = () => checkAwake(device)
    try {
      check()
      if (command === "close_game") {
        const reply = await helper.close(host, check)
        if (reply.ok)
          debug("Closed %s on %s", reply.closed ?? "nothing", device.name)
        else failed(reply.error ?? "closing failed")
      } else if (command === "open_app") {
        const titleId = data.trim().toUpperCase()
        if (!titleId) return
        const reply = await helper.launch(host, titleId, check)
        if (reply.ok) debug("Opened %s on %s", titleId, device.name)
        else failed(reply.error ?? "opening failed")
      }
      // After a refusal too: the game before may be closed by now.
      await refresh(device)
    } catch (error) {
      failed(error instanceof Error ? error.message : String(error))
    }
  }

  return { observe, handle, refresh }
}
