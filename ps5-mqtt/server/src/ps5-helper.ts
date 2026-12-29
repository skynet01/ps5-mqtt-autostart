// Running apps, Close game and Open app for jailbroken PS5s.
//
// PlayStation's own network protocols can wake a PS5 and put it in rest mode,
// but can't list what runs on it, close a game or open an app by its title id.
// For that the add-on sends a small payload (ps5-helper/ in this repository)
// to the console's ELF loader (elfldr, port 9021) when it needs it. The loader
// that WebKit Autoloader starts takes payloads only from the PS5 itself, so the
// add-on then goes through Payload Manager on the PS5 (port 8084): upload the
// payload, start it, delete the file. Nothing stays on the console. The payload
// answers on HELPER_PORT, one command per connection, and exits after a minute
// without commands. Each copy the add-on sends carries a random token, made when
// the add-on starts, and refuses commands without that token.
import { randomBytes } from "crypto"
import * as fs from "fs"
import * as http from "http"
import * as net from "net"
import createDebugger from "debug"

import type { Playstation } from "./device"
import { HaMqtt } from "./util/ha-mqtt"

const debug = createDebugger("@ha:ps5:helper")

export const HELPER_PORT = 9095
export const LOADER_PORT = 9021
export const MANAGER_PORT = 8084
// Its name in Payload Manager, only while it is being started.
const MANAGER_ID = "ps5-mqtt-helper"
export const TOKEN_MARKER = "@@PS5MQTT-HELPER-TOKEN@@"
const TOKEN_LENGTH = 32
const TITLE_ID = /^[A-Z]{4}\d{5}$/

export interface HelperApp {
  pid: number
  app_id: number
  title_id: string
  name: string
  kind: "app" | "system"
  game: boolean
}

export interface HelperList {
  ok: true
  running: { title_id: string; name: string } | null
  apps: HelperApp[]
}

export interface HelperReply {
  ok: boolean
  error?: string
  [key: string]: unknown
}

export interface HelperOptions {
  elf: Buffer
  helperPort?: number
  loaderPort?: number
  managerPort?: number
  token?: string
  // How long to wait for a copy just sent to start listening.
  startTimeoutMs?: number
  connectTimeoutMs?: number
}

// Called right before anything is sent to the console, so also after waiting
// for another command. Throws to stop the command.
export type Check = () => void

export function isTitleId(value: string): boolean {
  return TITLE_ID.test(value)
}

// The ELF with the token written after its marker.
export function patchToken(elf: Buffer, token: string): Buffer {
  if (token.length !== TOKEN_LENGTH)
    throw new Error(`the token must be ${TOKEN_LENGTH} characters`)
  const marker = Buffer.from(TOKEN_MARKER, "latin1")
  const at = elf.indexOf(marker)
  if (at < 0 || elf.indexOf(marker, at + 1) >= 0)
    throw new Error("the helper has no single token marker")
  const patched = Buffer.from(elf)
  patched.write(token, at + marker.length, "latin1")
  return patched
}

// Connecting can take a while, so the check runs again before the first byte.
function passes(check: Check, socket: net.Socket): boolean {
  try {
    check()
    return true
  } catch (error) {
    socket.destroy(error as Error)
    return false
  }
}

function request(
  host: string,
  port: number,
  line: string,
  timeoutMs: number,
  check: Check,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port })
    const chunks: Buffer[] = []
    socket.setTimeout(timeoutMs, () =>
      socket.destroy(new Error(`no answer from ${host}:${port}`)),
    )
    socket.on("connect", () => {
      if (passes(check, socket)) socket.write(line + "\n")
    })
    socket.on("data", (chunk) => chunks.push(chunk as Buffer))
    socket.on("error", reject)
    socket.on("close", () =>
      resolve(Buffer.concat(chunks).toString("utf8").trim()),
    )
  })
}

function send(
  host: string,
  port: number,
  data: Buffer,
  timeoutMs: number,
  check: Check,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port })
    socket.setTimeout(timeoutMs, () =>
      socket.destroy(new Error(`${host}:${port} didn't take the helper`)),
    )
    socket.on("error", reject)
    // elfldr keeps the connection open while the payload runs: once the
    // whole file is sent, stop waiting and let go of the socket.
    socket.on("connect", () => {
      if (!passes(check, socket)) return
      socket.end(data, () => {
        socket.setTimeout(0)
        socket.destroy()
        resolve()
      })
    })
  })
}

// One request to Payload Manager. Resolves with the body of a 2xx answer.
function askManager(
  host: string,
  port: number,
  method: "GET" | "POST",
  path: string,
  timeoutMs: number,
  body?: Buffer,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const call = http.request(
      {
        host,
        port,
        method,
        path,
        agent: false,
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "X-PLDMGR-Request": "1",
          "Content-Length": body?.length ?? 0,
        },
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on("data", (chunk) => chunks.push(chunk as Buffer))
        response.on("error", reject)
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8").trim()
          const status = response.statusCode ?? 0
          if (status >= 200 && status < 300) resolve(text)
          else reject(new Error(answerError(text) || `HTTP ${status}`))
        })
      },
    )
    call.on("error", reject)
    call.end(body)
  })
}

// Its API answers {"ok":false,"error":"...","message":"..."}, the rest text.
function answerError(text: string): string {
  try {
    return (JSON.parse(text) as { message?: string }).message ?? text
  } catch {
    return text
  }
}

// Start the helper through Payload Manager (0.6.5 or newer), then delete it.
async function startThroughManager(
  host: string,
  port: number,
  elf: Buffer,
  timeoutMs: number,
  check: Check,
): Promise<void> {
  const ask = (method: "GET" | "POST", path: string, body?: Buffer) =>
    askManager(host, port, method, path, timeoutMs, body)
  // Before the upload, so an older version or a turned off API leaves no file.
  const info = JSON.parse(await ask("GET", "/api/v1/info")) as {
    enabled?: boolean
  }
  if (!info.enabled)
    throw new Error("Payload API is off in Payload Manager's settings")
  check()
  await ask(
    "POST",
    `/manage:upload?filename=${MANAGER_ID}.elf&mode=replace`,
    elf,
  )
  const slot = `local/${MANAGER_ID}`
  try {
    check()
    await ask("POST", `/api/v1/launch?slot=${encodeURIComponent(slot)}`)
  } finally {
    await ask("POST", `/manage:delete?slot=${encodeURIComponent(slot)}`).catch(
      (error) => debug("Payload Manager on %s kept %s: %o", host, slot, error),
    )
  }
}

// Whether something listens there, within timeoutMs.
function listens(host: string, port: number, timeoutMs: number) {
  return new Promise<boolean>((resolve) => {
    const socket = net.createConnection({ host, port })
    const finish = (open: boolean) => {
      clearTimeout(timer)
      socket.destroy()
      resolve(open)
    }
    // Not socket.setTimeout: it doesn't bound a name lookup.
    const timer = setTimeout(() => finish(false), timeoutMs)
    socket.once("connect", () => finish(true))
    socket.once("error", () => finish(false))
  })
}

const describe = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function createPs5Helper(options: HelperOptions) {
  const helperPort = options.helperPort ?? HELPER_PORT
  const loaderPort = options.loaderPort ?? LOADER_PORT
  const managerPort = options.managerPort ?? MANAGER_PORT
  const token = options.token ?? randomBytes(TOKEN_LENGTH / 2).toString("hex")
  const elf = patchToken(options.elf, token)
  const startTimeoutMs = options.startTimeoutMs ?? 8000
  const connectTimeoutMs = options.connectTimeoutMs ?? 15000
  // One command at a time per console.
  const queues = new Map<string, Promise<unknown>>()

  async function ask(
    host: string,
    command: string,
    check: Check,
  ): Promise<HelperReply> {
    check()
    const text = await request(
      host,
      helperPort,
      `${token} ${command}`,
      connectTimeoutMs,
      check,
    )
    if (!text) throw new Error("the helper closed the connection")
    return JSON.parse(text) as HelperReply
  }

  async function start(host: string, check: Check): Promise<void> {
    check()
    debug("Sending the helper to %s:%d", host, loaderPort)
    try {
      await send(host, loaderPort, elf, connectTimeoutMs, check)
    } catch (loaderError) {
      check() // the PS5 went to rest mode: say that instead
      debug("Sending the helper to Payload Manager on %s", host)
      try {
        await startThroughManager(
          host,
          managerPort,
          elf,
          connectTimeoutMs,
          check,
        )
      } catch (managerError) {
        check()
        // eslint-disable-next-line preserve-caught-error -- its message is kept
        throw new Error(
          `neither the PS5's ELF loader (port ${loaderPort}: ${describe(loaderError)}) nor Payload Manager (port ${managerPort}: ${describe(managerError)}) took the helper: is the jailbreak loaded?`,
        )
      }
    }
    const until = Date.now() + startTimeoutMs
    while (Date.now() < until) {
      await sleep(250)
      const left = until - Date.now()
      if (left > 0 && (await listens(host, helperPort, left))) return
    }
    throw new Error("the helper didn't start on the PS5")
  }

  async function runNow(
    host: string,
    command: string,
    check: Check,
  ): Promise<HelperReply> {
    try {
      const reply = await ask(host, command, check)
      // A copy from before the add-on restarted: it exits on a wrong token.
      if (!reply.ok && reply.error === "wrong token") {
        await sleep(500)
        await start(host, check)
        return await ask(host, command, check)
      }
      return reply
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== "ECONNREFUSED") throw error
      await start(host, check)
      return await ask(host, command, check)
    }
  }

  function run(
    host: string,
    command: string,
    check: Check = () => undefined,
  ): Promise<HelperReply> {
    const previous = queues.get(host) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(() => runNow(host, command, check))
    queues.set(host, next)
    return next
  }

  return {
    list: (host: string, check?: Check) => run(host, "list", check),
    close: (host: string, check?: Check) => run(host, "close", check),
    launch: (host: string, titleId: string, check?: Check) => {
      if (!isTitleId(titleId))
        return Promise.reject(new Error(`"${titleId}" isn't a title id`))
      return run(host, `launch ${titleId}`, check)
    },
  }
}

export type Ps5Helper = ReturnType<typeof createPs5Helper>

export function loadHelper(path: string | undefined): Ps5Helper | undefined {
  if (!path || !fs.existsSync(path)) return undefined
  return createPs5Helper({ elf: fs.readFileSync(path) })
}

// What the "running app" sensor shows.
export interface AppsState {
  // null: not known, which Home Assistant shows as "unknown".
  state: string | null
  title_id: string | null
  apps: { title_id: string; name: string }[]
  error?: string
}

export function appsState(list: HelperList): AppsState {
  return {
    state: list.running?.name || list.running?.title_id || "none",
    title_id: list.running?.title_id ?? null,
    apps: list.apps
      .filter((app) => app.kind === "app")
      .map(({ title_id, name }) => ({ title_id, name })),
  }
}

// The running app from the console's own status reply, which some firmware
// includes. undefined when it names none: that isn't proof nothing runs.
export function reportedApp(device: Playstation): AppsState | undefined {
  const id = device.extras?.["running-app-titleid"]?.trim() ?? ""
  const titleId = /^[A-Z]{4}\d{5}/.exec(id)?.[0] ?? null
  const name = device.extras?.["running-app-name"]?.trim() || titleId
  if (!name) return undefined
  return {
    state: name,
    title_id: titleId,
    apps: titleId ? [{ title_id: titleId, name }] : [],
  }
}

export const appsTopic = (device: Playstation) => `ps5-mqtt/${device.id}/apps`

// Home Assistant entities for one console.
export function helperEntities(
  discoveryTopic: string,
  device: Playstation,
): [string, object][] {
  const availability = [
    {
      topic: `ps5-mqtt/${device.id}`,
      value_template: "{{ value_json.device_status }}",
    },
  ]
  const common = {
    availability,
    device: HaMqtt.getMqttDeviceConfig(device),
  }
  const id = device.id
  return [
    [
      `${discoveryTopic}/sensor/${id}/running_app/config`,
      {
        ...common,
        name: "running app",
        unique_id: `${id}_running_app_ps5mqtt`,
        state_topic: appsTopic(device),
        value_template: "{{ value_json.state }}",
        json_attributes_topic: appsTopic(device),
        icon: "mdi:application",
      },
    ],
    [
      `${discoveryTopic}/button/${id}/close_game/config`,
      {
        ...common,
        name: "close game",
        unique_id: `${id}_close_game_ps5mqtt`,
        command_topic: `ps5-mqtt/${id}/set/close_game`,
        payload_press: "PRESS",
        icon: "mdi:close-box-outline",
      },
    ],
    [
      `${discoveryTopic}/button/${id}/refresh_apps/config`,
      {
        ...common,
        name: "refresh running app",
        unique_id: `${id}_refresh_apps_ps5mqtt`,
        command_topic: `ps5-mqtt/${id}/set/refresh_apps`,
        payload_press: "PRESS",
        icon: "mdi:refresh",
        entity_category: "diagnostic",
      },
    ],
    [
      `${discoveryTopic}/text/${id}/open_app/config`,
      {
        ...common,
        name: "open app",
        unique_id: `${id}_open_app_ps5mqtt`,
        command_topic: `ps5-mqtt/${id}/set/open_app`,
        state_topic: appsTopic(device),
        value_template: "{{ value_json.title_id or '' }}",
        pattern: "^([A-Z]{4}[0-9]{5})?$",
        min: 0,
        max: 9,
        icon: "mdi:play-box-outline",
      },
    ],
  ]
}
