import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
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

import { openReactorSession, type ReactorSession } from "./reactor-session"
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
  // After a launch, wait this long and check the port again (0 = off).
  verifyMs: number
  // What to do after that wait; both off by default.
  goToGames: boolean
  restartIfPortClosed: boolean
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
  verify_seconds?: number
  go_to_games?: boolean
  restart_if_port_closed?: boolean
}

// How Reactor's OCR misreads a title on the small tile label. Measured with its
// model on its home-screen captures (tests/fixtures/title): "PS5Upload Minion"
// always reads "PSSUpload Minion", and "Netflix" reads "Netix" at 720p. One
// wrong letter fails both Starts with and Exact, so these count as the title.
export function misreadings(title: string): string[] {
  if (title.toLowerCase() === "netflix") return ["Netix"]
  return [
    ...new Set([title.replace(/5/g, "S"), title.replace(/(ps)5/gi, "$1S")]),
  ].filter((reading) => reading !== title)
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
  verifyMs: 0,
  goToGames: false,
  restartIfPortClosed: false,
}

export function resolveAutostartOptions(
  raw: RawAutostartOptions = {},
): AutostartOptions {
  const title = raw.title?.trim() || DEFAULT_AUTOSTART.title
  const readings =
    raw.title_readings?.map((r) => r.trim()).filter(Boolean) ??
    misreadings(title)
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
    verifyMs:
      Number.isFinite(raw.verify_seconds) && (raw.verify_seconds as number) > 0
        ? Math.round((raw.verify_seconds as number) * 1000)
        : 0,
    goToGames: raw.go_to_games ?? DEFAULT_AUTOSTART.goToGames,
    restartIfPortClosed:
      raw.restart_if_port_closed ?? DEFAULT_AUTOSTART.restartIfPortClosed,
  }
}

export type VerifyAction = "games" | "restart" | "none"

// After the wait: the app's port open (or no port to check) means it
// started, so go to the Games tab if asked; refused means it didn't, so
// restart the console if asked (the restart is a wake, which launches again).
export function verifyAction(
  port: PortState | undefined,
  { goToGames, restartIfPortClosed }: AutostartOptions,
  activeTitle?: string,
): VerifyAction {
  if (activeTitle) return "none"
  if ((port === "open" || port === undefined) && goToGames) return "games"
  if (port === "closed" && restartIfPortClosed) return "restart"
  return "none"
}

// Automatic restarts allowed per window, so an app that never comes up
// cannot reboot the console in a loop.
export const MAX_VERIFY_RESTARTS = 2
export const VERIFY_RESTART_WINDOW_MS = 30 * 60_000

export function createRestartBudget(
  max = MAX_VERIFY_RESTARTS,
  windowMs = VERIFY_RESTART_WINDOW_MS,
  now: () => number = Date.now,
) {
  const used: number[] = []
  return {
    take(): boolean {
      const t = now()
      while (used.length && t - used[0] >= windowMs) used.shift()
      if (used.length >= max) return false
      used.push(t)
      return true
    },
  }
}

// Starts-with matching needs the patched Reactor; its image marks that with a
// title-prefix file next to the binary (arm64 only). With the official build,
// fall back to exact matching instead of sending a field it rejects.
export function reactorSupportsTitlePrefix(reactorPath: string) {
  return existsSync(path.join(path.dirname(reactorPath), "title-prefix"))
}

export function withReactorFeatures(
  options: AutostartOptions,
  titlePrefixSupported: boolean,
): AutostartOptions {
  return options.titlePrefix && !titlePrefixSupported
    ? { ...options, titlePrefix: false }
    : options
}

// Both tabs read the small label beside the focused tile (Reactor's default
// region). The large title lower on the Media page is drawn late, and not at
// all for some tiles, so a walk reading it went past the wanted tile.
// "direct": from the home screen, go up to the Games / Media switch and pick
// the tab there (the console is usually on the home screen after a wake).
// "menu": Reactor's games-menu / media-menu, which go through the control
// center's Home icon first and work from anywhere, but take seconds longer.
export type AutostartRoute = "direct" | "menu"

// The Games / Media switch's entries, as Reactor's tab macros find them.
const TAB_SWITCH = {
  strip: { x: 0, y: 14, w: 240, h: 14 },
  line: { y: 4, h: 9 },
  gap: 10,
}

export function buildAutostartMacro(
  { title, readings, titlePrefix, tab, goHomeFirst }: AutostartOptions,
  route: AutostartRoute = "direct",
) {
  const select = {
    action: "select_title",
    title,
    ...(readings.length ? { readings } : {}),
    ...(titlePrefix ? { title_match: "prefix" } : {}),
    max_moves: 20,
    // Two frames this far apart must both match before Cross (default 800).
    confirm_ms: 300,
  }
  return {
    name: "autostart",
    // Reactor's default is 2000 ms between connecting and the first press.
    start_delay_ms: 500,
    steps: [
      // PS opens the control center, even over a game; Home then leaves it.
      ...(goHomeFirst
        ? [
            { button: "ps", hold_ms: 150, wait_ms: 1000 },
            { action: "home", wait_ms: 1500 },
          ]
        : []),
      { button: "circle", wait_ms: 300 },
      ...(route === "menu"
        ? [{ action: "macro", name: `${tab}-menu` }]
        : [
            // Up reaches the switch from the row or the hero below it.
            { button: "up", wait_ms: 200, repeat: 3 },
            {
              action: "select_title",
              max_moves: 2,
              wait_for_screen: true,
              entries: { ...TAB_SWITCH, nth: tab === "games" ? 1 : 2 },
            },
          ]),
      // Menu route, Media: the menu can leave the focus on the hero's Start
      // button; up three times reaches the switch, down enters the row. The
      // direct route's Cross on the switch already focuses the first tile.
      ...(tab === "media" && route === "menu"
        ? [
            { button: "up", wait_ms: 200, repeat: 3 },
            { button: "down", wait_ms: 300 },
          ]
        : []),
      select,
      // Keep the session up a moment so the console takes the Cross press.
      { action: "wait", ms: 700 },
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
  return (
    app ||
    device.activity?.titleName ||
    device.activity?.titleId ||
    device.extras?.["running-app-titleid"] ||
    device.extras?.["running-app-name"] ||
    undefined
  )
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

// The tile titles OCR read during a walk, quoted as Reactor logs them.
function titlesRead(stderr: string) {
  return [...stderr.matchAll(/: tile \d+: read ("(?:[^"\\]|\\.)*")/g)].map(
    ([, title]) => title,
  )
}

// One line with the titles OCR read and the end of Reactor's output (which step
// failed), with anything that looks like a key redacted.
export function describeReactorFailure(error: unknown, lines = 8) {
  const { stderr, message } = error as { stderr?: string; message?: string }
  if (takionInitTimedOut(stderr ?? "")) {
    return "Reactor play failed: Takion received no init ACK. Check Remote Play UDP connectivity to the PS5 and Docker host networking."
  }
  const all = (stderr ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  // Ending a session logs more chiaki lines than fit here.
  const own = all.filter((line) => !line.startsWith("[chiaki I]"))
  const tail = (own.length ? own : all).slice(-lines).join(" | ")
  const titles = titlesRead(stderr ?? "")
  const read = titles.length ? `Titles read: ${titles.join(", ")} | ` : ""
  return `Reactor play failed: ${read}${tail || message || "no output"}`
    .replace(/\b[0-9a-fA-F]{16,}\b/g, "<redacted>")
    .slice(0, 1500)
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

function takionInitTimedOut(message: string) {
  return (
    message.includes("Takion failed to receive init ack") &&
    message.includes(
      "session failed: connect: timed out waiting for the session to connect",
    )
  )
}

export function retryableSessionFailure(message: string) {
  if (message.includes("Cross pressed")) return false
  return (
    takionInitTimedOut(message) ||
    /session failed: step \d+\/\d+ [a-z_]+: the console ended the session/.test(
      message,
    )
  )
}

export const SESSION_RETRY_DELAY_MS = 5_000

// After a session that found no home screen: long enough for the PS5 to load it
// and to let go of that session (5 s was met with "Remote is already in use").
export const HOME_SCREEN_RETRY_DELAY_MS = 9_000

// The PS5 still holds the last session for a few seconds after it ends.
export function remoteAlreadyInUse(message: string) {
  return /Remote is already in use|Remote Play on Console is already in use/.test(
    message,
  )
}

// How long a launch keeps retrying while the PS5 refuses Remote Play, as it
// does on its profile screen after a wake.
export const PROFILE_WAIT_MS = 30_000

export async function playWithRetries(
  name: string,
  play: (route: AutostartRoute) => Promise<unknown>,
  canLaunch: () => boolean,
  wait: (ms: number) => Promise<void> = sleep,
  now = Date.now,
) {
  const deadline = now() + PROFILE_WAIT_MS
  let route: AutostartRoute = "direct"
  let misses = 0
  for (let attempt = 1; ; attempt++) {
    if (!canLaunch()) {
      debug(
        "Cancelled launch on %s: wake expired, autostart off or game running",
        name,
      )
      return false
    }
    try {
      await play(route)
      return true
    } catch (error) {
      const { stderr = "" } = error as { stderr?: string }
      if (stderr.includes("Cross pressed")) throw error
      const missed = route === "direct" && directRouteMissedSwitch(stderr)
      const busy = remoteAlreadyInUse(stderr)
      if (!missed && !busy && !retryableSessionFailure(stderr)) throw error
      if (!canLaunch()) return false
      const delay = missed ? HOME_SCREEN_RETRY_DELAY_MS : SESSION_RETRY_DELAY_MS
      // A single Takion timeout can consume the entire window. Allow one retry.
      if (attempt > 1 && now() + delay >= deadline) throw error
      if (missed && ++misses >= 2) route = "menu"
      debug(
        "%s on %s. Retrying via %s in %d ms",
        busy
          ? "Remote Play busy"
          : missed
            ? "Home screen unavailable"
            : takionInitTimedOut(stderr)
              ? "Takion init timeout"
              : "Session ended",
        name,
        route,
        delay,
      )
      await wait(delay)
      if (attempt > 1 && now() >= deadline) throw error
    }
  }
}

// The direct route failed at the tab switch (not on the home screen), before
// any Cross: safe to start over on the menu route.
export function directRouteMissedSwitch(message: string) {
  return /session failed: step \d+\/\d+ select_title: entry /.test(message)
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
  const pending = new Set<string>()

  // Only the newest wake can run. Let any in-flight Reactor process finish
  // before starting a second session on this console.
  async function drain(id: string) {
    if (running.has(id)) return
    running.add(id)
    try {
      while (pending.delete(id)) {
        const device = latest.get(id)
        const wake = enabled.get(id)
        if (!device || !wake || !awake.get(id) || device.transitioning) continue
        const current = () => latest.get(id) ?? device
        const valid = () =>
          enabled.get(id) === wake &&
          awake.get(id) === true &&
          !current().transitioning &&
          current().address.address === device.address.address
        try {
          await launch(device, valid, current)
        } catch (error) {
          reportError(error)
        }
      }
    } finally {
      running.delete(id)
    }
  }

  return {
    setEnabled(id: string, on: boolean) {
      if (on) {
        if (!enabled.has(id)) enabled.set(id, Symbol())
      } else {
        enabled.delete(id)
        pending.delete(id)
      }
    },
    observe(devices: readonly Device[]) {
      for (const device of devices) {
        if (device.type !== "PS5") continue

        const { id } = device
        const previous = latest.get(id)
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
        if (!enabled.has(id)) continue
        if (
          !isAwake ||
          device.transitioning ||
          (previous && previous.address.address !== device.address.address)
        ) {
          // Invalidate permanently, even if the same PS5 wakes during verify.
          if (wasAwake) enabled.set(id, Symbol())
          pending.delete(id)
        }
        const woke =
          wasAwake === false ||
          (wasAwake === undefined && now() - startedAt >= STARTUP_GRACE_MS)
        if (isAwake && woke && !device.transitioning) {
          if (running.has(id))
            debug(
              "Queued a new wake on %s while the last launch finishes",
              device.name,
            )
          pending.add(id)
          void drain(id)
        }
      }
    },
  }
}

// Write Reactor's keys and config for one console into `directory`, from
// the console's playactor Remote Play registration. Returns the config path.
export async function writeReactorSession(
  directory: string,
  credentialStoragePath: string,
  device: Device,
  loginPasscode?: string,
) {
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
  const keys = path.join(directory, "keys.json")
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
  return config
}

// Turn a console fully off through Reactor's shutdown macro (Power menu,
// Turn Off PS5). A console that is off cannot be woken over the network.
export function createReactorPowerOff(
  reactor: string,
  credentialStoragePath: string,
  loginPasscode?: string,
) {
  return async (device: Device) => {
    const directory = await mkdtemp(path.join(tmpdir(), "ps5-mqtt-poweroff-"))
    try {
      const config = await writeReactorSession(
        directory,
        credentialStoragePath,
        device,
        loginPasscode,
      )
      await execute(reactor, ["play", "shutdown", "--config", config], {
        timeout: 90_000,
      }).catch((error: unknown) => {
        throw new Error(describeReactorFailure(error))
      })
      debug("Turned %s off", device.name)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
}

// Keep the Remote Play session open over a wait after the launch no longer than
// this, so one connection does everything. Over a longer wait, connect again.
export const MAX_SESSION_HOLD_MS = 120_000

export function createMinionLauncher(
  reactor: string,
  credentialStoragePath: string,
  loginPasscode?: string,
  options: AutostartOptions = DEFAULT_AUTOSTART,
  screenshotDir = path.join(path.dirname(credentialStoragePath), "screenshots"),
  restartBudget = createRestartBudget(),
): Launch {
  return async (device, stillEnabled, current) => {
    const directory = await mkdtemp(path.join(tmpdir(), "ps5-mqtt-autostart-"))
    let session: ReactorSession | undefined
    try {
      const macro = path.join(directory, "autostart.json")
      const menuMacro = path.join(directory, "autostart-menu.json")
      const config = await writeReactorSession(
        directory,
        credentialStoragePath,
        device,
        loginPasscode,
      )
      await writeFile(macro, JSON.stringify(buildAutostartMacro(options)))
      await writeFile(
        menuMacro,
        JSON.stringify(buildAutostartMacro(options, "menu")),
      )

      debug("%s woke up: opening %s", device.name, options.title)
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
      if (!stderr.includes("discovery: Awake {") || !stillEnabled()) {
        debug(
          "Skipping launch on %s: wake expired or console not awake",
          device.name,
        )
        return
      }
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
      // Reconnects only when the PS5 ended the session.
      const play = async (name: string, timeoutMs: number) => {
        if (!session?.isOpen()) {
          await session?.close()
          session = undefined
          session = await openReactorSession(
            reactor,
            config,
            MAX_SESSION_HOLD_MS + 60_000,
          )
          debug("Connected to %s over Remote Play", device.name)
        }
        await session.play(name, timeoutMs)
      }
      const canLaunch = () =>
        stillEnabled() &&
        !shouldSkipForGame(runningGame("", current()), options)
      const opened = await playWithRetries(
        device.name,
        (route) => play(route === "direct" ? macro : menuMacro, 90_000),
        canLaunch,
      ).catch(async (error: unknown) => {
        const saved = await keepFailureScreenshots(directory, screenshotDir)
        throw new Error(
          describeReactorFailure(error) +
            (saved.length
              ? ` (screenshots kept in ${screenshotDir}: ${saved.join(", ")})`
              : ""),
        )
      })
      if (!opened) return
      debug("Opened %s on %s", options.title, device.name)

      if (
        options.verifyMs > 0 &&
        (options.goToGames ||
          (options.restartIfPortClosed && options.probePort !== undefined))
      ) {
        if (!options.goToGames || options.verifyMs > MAX_SESSION_HOLD_MS)
          await session?.close()
        await sleep(options.verifyMs)
        if (!stillEnabled()) return
        const port =
          options.probePort === undefined
            ? undefined
            : await probePort(device.address.address, options.probePort, 3_000)
        // The user may have started a game during the verification delay
        // or while the port check was outstanding. Never restart over it.
        if (!stillEnabled()) return
        const action = verifyAction(port, options, runningGame("", current()))
        debug(
          "After launch on %s (%d ms): port %s is %s",
          device.name,
          options.verifyMs,
          options.probePort ?? "-",
          port ?? "not checked",
        )
        if (action === "games") {
          // Reactor's games-menu: PS, down to the Home icon, Cross, Games.
          const goToGames = () => play("games-menu", 60_000)
          await goToGames()
            // The app's start can end the session: connect once more.
            .catch((error: { stderr: string }) => {
              if (!retryableSessionFailure(error.stderr)) throw error
              return goToGames()
            })
            .catch((error: unknown) => {
              throw new Error(describeReactorFailure(error))
            })
          debug("Went to the Games tab on %s", device.name)
        } else if (action === "restart") {
          if (!restartBudget.take()) {
            throw new Error(
              `${options.title} did not open port ${options.probePort}; not restarting ${device.name} again (${MAX_VERIFY_RESTARTS} restarts in the last ${VERIFY_RESTART_WINDOW_MS / 60_000} minutes)`,
            )
          }
          debug(
            "%s did not open port %d; restarting %s",
            options.title,
            options.probePort,
            device.name,
          )
          await session?.close()
          await execute(reactor, ["power", "restart", "--config", config], {
            timeout: 120_000,
          }).catch((error: unknown) => {
            throw new Error(describeReactorFailure(error))
          })
        }
      }
    } finally {
      await session?.close()
      await rm(directory, { recursive: true, force: true })
    }
  }
}
