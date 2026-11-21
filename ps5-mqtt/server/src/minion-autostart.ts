import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import createDebugger from "debug"

import type { Device } from "./redux/types"

const execute = promisify(execFile)
const debug = createDebugger("@ha:ps5:minion")

const minion = {
  name: "minion",
  steps: [
    { button: "circle", wait_ms: 350 },
    { action: "macro", name: "media-menu" },
    // Land on the tile row whether switching tabs or already on Media.
    { button: "up", wait_ms: 250 },
    { button: "down", wait_ms: 400 },
    {
      action: "select_title",
      title: "PS5Upload Minion",
      readings: ["PS5 Upload Minion"],
      region: { x: 55, y: 237, w: 240, h: 26 },
      max_moves: 20,
    },
    { action: "wait", ms: 2000 },
  ],
}

type Launch = (device: Device, stillEnabled: () => boolean) => Promise<void>

export function decodePlayactorRegistrationKey(encoded?: string) {
  if (!encoded || !/^(?:[a-f\d]{2}){1,16}$/i.test(encoded)) return undefined

  // Playactor stores the wire encoding. Reactor expects the underlying text.
  const key = Buffer.from(encoded, "hex").toString("latin1").replace(/\0+$/, "")
  return /^[a-f\d]{1,16}$/i.test(key) ? key : undefined
}

export function createMinionAutostart(
  launch: Launch,
  reportError: (error: unknown) => void,
) {
  const enabled = new Map<string, symbol>()
  const awake = new Map<string, boolean>()
  const running = new Set<string>()

  return {
    setEnabled(id: string, on: boolean) {
      if (on) {
        if (!enabled.has(id)) enabled.set(id, Symbol())
      } else {
        enabled.delete(id)
      }
    },
    observe(devices: readonly Device[]) {
      for (const device of devices) {
        if (device.type !== "PS5") continue

        const { id } = device
        const wasAwake = awake.get(id)
        const isAwake = device.available && device.status === "AWAKE"
        awake.set(id, isAwake)
        const optIn = enabled.get(id)
        if (isAwake && wasAwake === false && optIn && !running.has(id)) {
          const stillEnabled = () =>
            enabled.get(id) === optIn && awake.get(id) === true
          running.add(id)
          void launch(device, stillEnabled)
            .catch(reportError)
            .finally(() => running.delete(id))
        }
      }
    },
  }
}

export function createMinionLauncher(
  reactor: string,
  credentialStoragePath: string,
  loginPasscode?: string,
): Launch {
  return async (device, stillEnabled) => {
    const credentials = await readFile(credentialStoragePath, "utf8")
      .then(
        (text) =>
          JSON.parse(text) as Record<
            string,
            { registration?: Record<string, string> }
          >,
      )
      .catch(() => {
        throw new Error("Could not read PS5 Remote Play registrations")
      })
    const registrations = Object.values(credentials)
      .map((entry) => entry.registration)
      .filter(
        (entry) =>
          entry?.["PS5-Mac"]?.replace(/:/g, "").toUpperCase() ===
          device.id.toUpperCase(),
      )
    const registKey = decodePlayactorRegistrationKey(
      registrations[0]?.["PS5-RegistKey"],
    )
    const morning = registrations[0]?.["RP-Key"]
    if (
      registrations.length !== 1 ||
      !registKey ||
      !morning ||
      !/^[a-f\d]{32}$/i.test(morning)
    ) {
      throw new Error("No matching PS5 Remote Play registration")
    }

    const directory = await mkdtemp(path.join(tmpdir(), "ps5-mqtt-minion-"))
    try {
      const keys = path.join(directory, "keys.json")
      const macro = path.join(directory, "minion.json")
      const config = path.join(directory, "config.json")
      await writeFile(
        keys,
        JSON.stringify({
          regist_key: registKey,
          morning,
          login_pin: /^\d{4}$/.test(loginPasscode ?? "")
            ? loginPasscode
            : undefined,
        }),
        { mode: 0o600 },
      )
      await writeFile(macro, JSON.stringify(minion))
      await writeFile(
        config,
        JSON.stringify({
          host: device.address.address,
          console: "ps5",
          keys_path: keys,
          connect_timeout_secs: 15,
          auto_pass: false,
        }),
      )

      if (!stillEnabled()) return
      const { stderr } = await execute(
        reactor,
        ["power", "state", "--config", config],
        { timeout: 10_000 },
      )
      if (stderr.includes("discovery: Awake { app: None }") && stillEnabled()) {
        await execute(reactor, ["play", macro, "--config", config], {
          timeout: 90_000,
        })
        debug("Opened the PS5Upload Minion tile on %s", device.name)
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
}
