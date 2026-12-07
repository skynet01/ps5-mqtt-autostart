import createDebugger from "debug"

import type { SmartCheckTrigger } from "./smart-check"

const debug = createDebugger("@ha:ps5:smart-check")

// The parts of a WebSocket this uses, so tests can pass a fake.
export interface MinimalSocket {
  send(data: string): void
  close(): void
  addEventListener(
    type: "open" | "message" | "close" | "error",
    listener: (event: { data?: unknown }) => void,
  ): void
}

export type SocketFactory = (url: string) => MinimalSocket

export interface HomeAssistantTriggerOptions {
  url: string
  token: string
  triggers: SmartCheckTrigger[]
  onTrigger: (entityId: string) => void
  createSocket?: SocketFactory
  // Reconnect pauses, longest last and then repeated.
  retryDelaysMs?: readonly number[]
}

// Home Assistant's state trigger config for one smart-check trigger.
export function toStateTrigger({
  entity_id,
  attribute,
  value,
}: SmartCheckTrigger) {
  return {
    trigger: "state",
    entity_id,
    ...(attribute ? { attribute } : {}),
    ...(value !== undefined ? { to: value } : {}),
  }
}

// Subscribe to the triggers over Home Assistant's websocket API and call
// onTrigger each time one fires. Home Assistant does the watching; nothing is
// polled. Reconnects after a drop. Returns a function that stops it.
export function watchHomeAssistantTriggers({
  url,
  token,
  triggers,
  onTrigger,
  createSocket = (u) => new WebSocket(u) as unknown as MinimalSocket,
  retryDelaysMs = [5_000, 15_000, 60_000],
}: HomeAssistantTriggerOptions): () => void {
  let stopped = false
  let failures = 0
  let socket: MinimalSocket | undefined
  let retry: ReturnType<typeof setTimeout> | undefined

  const connect = () => {
    if (stopped) return
    const ws = createSocket(url)
    socket = ws
    let subscribed = false

    ws.addEventListener("message", ({ data }) => {
      let message: {
        type?: string
        id?: number
        success?: boolean
        error?: { message?: string }
        event?: { variables?: { trigger?: { entity_id?: string } } }
      }
      try {
        message = JSON.parse(String(data))
      } catch {
        return
      }
      switch (message.type) {
        case "auth_required":
          ws.send(JSON.stringify({ type: "auth", access_token: token }))
          break
        case "auth_ok":
          ws.send(
            JSON.stringify({
              id: 1,
              type: "subscribe_trigger",
              trigger: triggers.map(toStateTrigger),
            }),
          )
          break
        case "auth_invalid":
          debug(
            "Home Assistant refused the token; smart-check triggers are off",
          )
          ws.close()
          break
        case "result":
          if (message.id === 1 && message.success) {
            subscribed = true
            failures = 0
            debug("Watching %d Home Assistant trigger(s)", triggers.length)
          } else if (message.id === 1) {
            debug(
              "Home Assistant rejected the triggers: %s",
              message.error?.message ?? "unknown error",
            )
          }
          break
        case "event": {
          const entityId = message.event?.variables?.trigger?.entity_id
          if (message.id === 1 && entityId) onTrigger(entityId)
          break
        }
      }
    })

    ws.addEventListener("close", () => {
      if (stopped) return
      const pause =
        retryDelaysMs[Math.min(failures, retryDelaysMs.length - 1)] ?? 60_000
      failures += 1
      debug(
        "Home Assistant connection closed%s; retrying in %d ms",
        subscribed ? "" : " before the triggers were set up",
        pause,
      )
      retry = setTimeout(connect, pause)
    })
    ws.addEventListener("error", () => {})
  }

  connect()

  return () => {
    stopped = true
    if (retry) clearTimeout(retry)
    socket?.close()
  }
}

// Where to reach Home Assistant's websocket API: through the Supervisor when
// running as an add-on, or from HOME_ASSISTANT_URL + HOME_ASSISTANT_TOKEN (a
// long-lived access token) when running in plain Docker.
export function homeAssistantApi(
  env: NodeJS.ProcessEnv,
): { url: string; token: string } | undefined {
  if (env.SUPERVISOR_TOKEN) {
    return {
      url: "ws://supervisor/core/websocket",
      token: env.SUPERVISOR_TOKEN,
    }
  }
  const base = env.HOME_ASSISTANT_URL?.trim().replace(/\/+$/, "")
  const token = env.HOME_ASSISTANT_TOKEN?.trim()
  if (!base || !token || !/^https?:\/\//i.test(base)) return undefined
  return { url: `${base.replace(/^http/i, "ws")}/api/websocket`, token }
}
