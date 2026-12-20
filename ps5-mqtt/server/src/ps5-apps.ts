// Connects the PS5 helper (./ps5-helper.ts) to MQTT and Home Assistant: the
// entities of each PS5, the commands they send, and the running-app state.
import type MQTT from "async-mqtt"
import createDebugger from "debug"

import type { Device } from "./redux/types"
import {
  appsState,
  appsTopic,
  helperEntities,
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

export function createPs5Apps({
  mqtt,
  discoveryTopic,
  helper,
  logError,
}: Ps5AppsOptions) {
  const known = new Map<string, Device["status"]>()

  const publish = (device: Device, state: AppsState) =>
    publishRetained(mqtt, appsTopic(device), JSON.stringify(state))

  async function refresh(device: Device) {
    if (!helper) return
    const reply = await helper.list(device.address.address)
    if (!reply.ok) throw new Error(reply.error ?? "the helper failed")
    const state = appsState(reply as unknown as HelperList)
    debug("%s runs %s", device.name, state.state)
    await publish(device, state)
  }

  // Called with every device list the store produces.
  function observe(devices: Device[]) {
    for (const device of devices) {
      if (device.type !== "PS5") continue
      const before = known.get(device.id)
      if (before === undefined) {
        for (const [topic, config] of helperEntities(discoveryTopic, device))
          void publishRetained(
            mqtt,
            topic,
            helper ? JSON.stringify(config) : "",
          )
      }
      known.set(device.id, device.status)
      // Nothing runs on a console in rest mode.
      if (helper && device.status === "STANDBY" && before !== "STANDBY")
        void publish(device, { state: "none", title_id: null, apps: [] })
    }
  }

  async function handle(device: Device, command: string, data: string) {
    if (!helper || device.type !== "PS5") return
    const host = device.address.address
    try {
      if (command === "close_game") {
        const reply = await helper.close(host)
        if (!reply.ok) throw new Error(reply.error ?? "closing failed")
        debug("Closed %s on %s", reply.closed ?? "nothing", device.name)
      } else if (command === "open_app") {
        const titleId = data.trim().toUpperCase()
        if (!titleId) return
        const reply = await helper.launch(host, titleId)
        if (!reply.ok) throw new Error(reply.error ?? "opening failed")
        debug("Opened %s on %s", titleId, device.name)
      }
      await refresh(device)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logError(`PS5 helper on ${device.name} (${command}): ${message}`)
    }
  }

  return { observe, handle, refresh }
}
