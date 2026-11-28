import { execFile } from "node:child_process"
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises"
import { createConnection } from "node:net"
import { tmpdir } from "node:os"
import { setTimeout as sleep } from "node:timers/promises"
import path from "node:path"
import { promisify } from "node:util"
import createDebugger from "debug"

import type { Device } from "./redux/types"

const execute = promisify(execFile)
const debug = createDebugger("@ha:ps5:minion")

export type AutostartTab = "games" | "media"

export interface AutostartOptions {
  enabled: boolean
  title: string
  readings: string[]
  // Match tiles whose name starts with the title (needs the patched Reactor).
  titlePrefix: boolean
  tab: AutostartTab
  // Skip the probe when undefined.
  probePort?: number
  delayMs: number
  skipIfGameRunning: boolean
  goHomeFirst: boolean
}

export interface RawAutostartOptions {
  enabled?: boolean
  title?: string
  title_readings?: string[]
  title_match?: string
  tab?: string
  probe_port?: number
  delay_seconds?: number
  skip_if_game_running?: boolean
  go_home_first?: boolean
}

// OCR misreadings Reactor is known to produce for a title.
const KNOWN_READINGS: Record<string, string[]> = {
  "PS5Upload Minion": ["PS5 Upload Minion"],
}

export const DEFAULT_AUTOSTART: AutostartOptions = {
  enabled: true,
  title: "Ratchet & Clank",
  readings: [],
  titlePrefix: true,
  tab: "games",
  probePort: 50431,
  delayMs: 0,
  // Off: without a PSN account nothing reports a background game.
  skipIfGameRunning: false,
  goHomeFirst: false,
}

export function resolveAutostartOptions(
  raw: RawAutostartOptions = {},
): AutostartOptions {
  const title = raw.title?.trim() || DEFAULT_AUTOSTART.title
  const readings =
    raw.title_readings?.map((r) => r.trim()).filter(Boolean) ??
    KNOWN_READINGS[title] ??
    []
  const tab: AutostartTab =
    raw.tab === undefined
      ? DEFAULT_AUTOSTART.tab
      : raw.tab.toLowerCase() === "media"
        ? "media"
        : "games"
  const port = raw.probe_port
  const probePort =
    port === undefined
      ? DEFAULT_AUTOSTART.probePort
      : Number.isInteger(port) && port > 0 && port < 65536
        ? port
        : undefined
  const seconds = raw.delay_seconds ?? 0
  const delayMs =
    Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0
  const match = raw.title_match?.toLowerCase()
  return {
    enabled: raw.enabled ?? DEFAULT_AUTOSTART.enabled,
    title,
    readings,
    titlePrefix:
      match === undefined
        ? DEFAULT_AUTOSTART.titlePrefix
        : match.startsWith("starts") || match === "prefix",
    tab,
    probePort,
    delayMs,
    skipIfGameRunning:
      raw.skip_if_game_running ?? DEFAULT_AUTOSTART.skipIfGameRunning,
    goHomeFirst: raw.go_home_first ?? DEFAULT_AUTOSTART.goHomeFirst,
  }
}

// The tile title sits in a different place on each home tab. Games uses
// Reactor's default region; the Media region was measured on the console.
// Left presses that reach the start of a home row from anywhere on it (the
// row does not wrap, so extra presses stay on the first tile). The walk then
// goes right, so a tile left of where the focus landed is still found.
export const ROW_START_PRESSES = 15

export function buildAutostartMacro({
  title,
  readings,
  titlePrefix,
  tab,
  goHomeFirst,
}: AutostartOptions) {
  const select = {
    action: "select_title",
    title,
    ...(readings.length ? { readings } : {}),
    ...(titlePrefix ? { title_match: "prefix" } : {}),
    ...(tab === "media" ? { region: { x: 55, y: 237, w: 240, h: 26 } } : {}),
    max_moves: 20,
  }
  return {
    name: "autostart",
    steps: [
      // PS opens the control center, even over a game; Home then leaves it.
      ...(goHomeFirst
        ? [
            { button: "ps", hold_ms: 150, wait_ms: 1000 },
            { action: "home", wait_ms: 1500 },
          ]
        : []),
      { button: "circle", wait_ms: 350 },
      { action: "macro", name: `${tab}-menu` },
      // Media: land on the tile row from wherever the focus is (the tab
      // switch, the row, or the hero's Start button below it). Up three times
      // reaches the switch even if a press is lost; down then enters the row.
      ...(tab === "media"
        ? [
            { button: "up", wait_ms: 300, repeat: 3 },
            { button: "down", wait_ms: 400 },
          ]
        : []),
      { button: "left", wait_ms: 200, repeat: ROW_START_PRESSES },
      select,
      { action: "wait", ms: 2000 },
    ],
  }
}

type Launch = (
  device: Device,
  stillEnabled: () => boolean,
  current: () => Device,
) => Promise<void>

// Discovery names the foreground title on some firmware (not on 12.20 with
// the game in the background). PSN presence needs a PSN account configured.
export function runningGame(powerState: string, device: Device) {
  const app = /Awake \{ app: Some\("([^"]*)"\) \}/.exec(powerState)?.[1]
  return app || device.activity?.titleName || undefined
}

// Run over a detected game only when told to go home first and not to skip.
export function shouldSkipForGame(
  game: string | undefined,
  { skipIfGameRunning, goHomeFirst }: AutostartOptions,
) {
  return game !== undefined && (skipIfGameRunning || !goHomeFirst)
}

export type PortState = "open" | "closed" | "unknown"

// "closed" only on an explicit refusal; silence or other errors are "unknown".
export function probePort(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<PortState> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port })
    const finish = (state: PortState) => {
      socket.destroy()
      resolve(state)
    }
    socket.setTimeout(timeoutMs, () => finish("unknown"))
    socket.once("connect", () => finish("open"))
    socket.once("error", (error: NodeJS.ErrnoException) =>
      finish(error.code === "ECONNREFUSED" ? "closed" : "unknown"),
    )
  })
}

// One line with the end of Reactor's output (what OCR read, which step failed),
// with anything that looks like a key redacted.
export function describeReactorFailure(error: unknown, lines = 8) {
  const { stderr, message } = error as { stderr?: string; message?: string }
  const tail = (stderr ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-lines)
    .join(" | ")
    .replace(/\b[0-9a-fA-F]{16,}\b/g, "<redacted>")
  return `Reactor play failed: ${tail || message || "no output"}`.slice(0, 1500)
}

// Screenshots kept from failed launches; the oldest go past this many.
export const KEPT_FAILURE_SCREENSHOTS = 20

// Copy the frames Reactor saved in its run folder (`screenshots/` next to the
// config, e.g. the refused frame of a failed step) to `dest`, then trim `dest`
// to the newest `keep` files. Returns the copied file names; never throws.
export async function keepFailureScreenshots(
  runDir: string,
  dest: string,
  keep = KEPT_FAILURE_SCREENSHOTS,
): Promise<string[]> {
  try {
    const source = path.join(runDir, "screenshots")
    const frames = (await readdir(source).catch(() => [])).filter((name) =>
      name.endsWith(".png"),
    )
    if (frames.length === 0) return []
    await mkdir(dest, { recursive: true })
    for (const name of frames) {
      await copyFile(path.join(source, name), path.join(dest, name))
    }
    const kept = await Promise.all(
      (await readdir(dest))
        .filter((name) => name.endsWith(".png"))
        .map(async (name) => ({
          name,
          at: (await stat(path.join(dest, name))).mtimeMs,
        })),
    )
    kept.sort((a, b) => b.at - a.at || b.name.localeCompare(a.name))
    for (const { name } of kept.slice(keep)) {
      await rm(path.join(dest, name), { force: true })
    }
    return frames
  } catch (error) {
    debug("Could not keep failure screenshots: %o", error)
    return []
  }
}

export function decodePlayactorRegistrationKey(encoded?: string) {
  if (!encoded || !/^(?:[a-f\d]{2}){1,16}$/i.test(encoded)) return undefined

  // Playactor stores the wire encoding. Reactor expects the underlying text.
  const key = Buffer.from(encoded, "hex").toString("latin1").replace(/\0+$/, "")
  return /^[a-f\d]{1,16}$/i.test(key) ? key : undefined
}

// A console first seen awake this long after start-up came online while the
// add-on was running (in rest mode it drops off the network, so the add-on
// never saw it asleep). One seen sooner was already on when the add-on started.
export const STARTUP_GRACE_MS = 30_000

export function createMinionAutostart(
  launch: Launch,
  reportError: (error: unknown) => void,
  now: () => number = Date.now,
  // Enable every PS5 as it is seen (autostart is on in the add-on options).
  enableAll = false,
) {
  const startedAt = now()
  const enabled = new Map<string, symbol>()
  const awake = new Map<string, boolean>()
  const running = new Set<string>()
  const latest = new Map<string, Device>()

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
        latest.set(id, device)
        if (enableAll && !enabled.has(id)) enabled.set(id, Symbol())
        const wasAwake = awake.get(id)
        // A failed check counts as not awake here, even while Home Assistant
        // still shows the console (one failure is tolerated there): a quick
        // restart is offline for about 20 s, inside that tolerance.
        const isAwake =
          device.available &&
          device.status === "AWAKE" &&
          !(device.checkFailures ?? 0)
        awake.set(id, isAwake)
        const optIn = enabled.get(id)
        const woke =
          wasAwake === false ||
          (wasAwake === undefined && now() - startedAt >= STARTUP_GRACE_MS)
        if (isAwake && woke && optIn && !running.has(id)) {
          const stillEnabled = () =>
            enabled.get(id) === optIn && awake.get(id) === true
          running.add(id)
          void launch(device, stillEnabled, () => latest.get(id) ?? device)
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
  options: AutostartOptions = DEFAULT_AUTOSTART,
  screenshotDir = path.join(path.dirname(credentialStoragePath), "screenshots"),
): Launch {
  return async (device, stillEnabled, current) => {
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

    const directory = await mkdtemp(path.join(tmpdir(), "ps5-mqtt-autostart-"))
    try {
      const keys = path.join(directory, "keys.json")
      const macro = path.join(directory, "autostart.json")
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
      await writeFile(macro, JSON.stringify(buildAutostartMacro(options)))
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

      if (options.delayMs > 0) {
        debug("Waiting %d ms before opening %s", options.delayMs, options.title)
        await sleep(options.delayMs)
      }
      if (!stillEnabled()) return
      const { stderr } = await execute(
        reactor,
        ["power", "state", "--config", config],
        { timeout: 10_000 },
      )
      if (!stderr.includes("discovery: Awake {") || !stillEnabled()) return
      const game = runningGame(stderr, current())
      if (shouldSkipForGame(game, options)) {
        debug("Skipping launch on %s: %s is running", device.name, game)
        return
      }
      if (options.probePort !== undefined) {
        const port = await probePort(
          device.address.address,
          options.probePort,
          3_000,
        )
        if (port !== "closed") {
          debug(
            "Skipping launch on %s: port %d is %s",
            device.name,
            options.probePort,
            port,
          )
          return
        }
      }
      if (stillEnabled()) {
        await execute(reactor, ["play", macro, "--config", config], {
          timeout: 90_000,
        }).catch(async (error: unknown) => {
          const saved = await keepFailureScreenshots(directory, screenshotDir)
          throw new Error(
            describeReactorFailure(error) +
              (saved.length
                ? ` (screenshots kept in ${screenshotDir}: ${saved.join(", ")})`
                : ""),
          )
        })
        debug("Opened %s on %s", options.title, device.name)
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
}
