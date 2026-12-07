import { describe, expect, it, jest } from "@jest/globals"

import {
  homeAssistantApi,
  type MinimalSocket,
  toStateTrigger,
  watchHomeAssistantTriggers,
} from "../ha-triggers"

class FakeSocket implements MinimalSocket {
  sent: unknown[] = []
  closed = false
  private listeners: Record<string, ((e: { data?: unknown }) => void)[]> = {}
  send(data: string) {
    this.sent.push(JSON.parse(data))
  }
  close() {
    this.closed = true
    this.emit("close")
  }
  addEventListener(type: string, listener: (e: { data?: unknown }) => void) {
    ;(this.listeners[type] ??= []).push(listener)
  }
  emit(type: string, data?: unknown) {
    for (const l of this.listeners[type] ?? [])
      l({ data: data === undefined ? undefined : JSON.stringify(data) })
  }
}

const triggers = [
  { entity_id: "media_player.reciever", attribute: "source", value: "PS4" },
  {
    entity_id: "media_player.office_speakers",
    attribute: "source",
    value: "PS4",
  },
]

describe("Home Assistant triggers", () => {
  it("builds state triggers on an attribute value", () => {
    expect(toStateTrigger(triggers[0])).toEqual({
      trigger: "state",
      entity_id: "media_player.reciever",
      attribute: "source",
      to: "PS4",
    })
    expect(toStateTrigger({ entity_id: "switch.tv" })).toEqual({
      trigger: "state",
      entity_id: "switch.tv",
    })
  })

  it("authenticates, subscribes and reports each trigger", () => {
    const sockets: FakeSocket[] = []
    const onTrigger = jest.fn()
    const stop = watchHomeAssistantTriggers({
      url: "ws://supervisor/core/websocket",
      token: "secret",
      triggers,
      onTrigger,
      createSocket: () => {
        const s = new FakeSocket()
        sockets.push(s)
        return s
      },
    })
    const ws = sockets[0]
    ws.emit("message", { type: "auth_required" })
    ws.emit("message", { type: "auth_ok" })
    expect(ws.sent).toEqual([
      { type: "auth", access_token: "secret" },
      {
        id: 1,
        type: "subscribe_trigger",
        trigger: triggers.map(toStateTrigger),
      },
    ])
    ws.emit("message", { id: 1, type: "result", success: true })
    ws.emit("message", {
      id: 1,
      type: "event",
      event: {
        variables: { trigger: { entity_id: "media_player.office_speakers" } },
      },
    })
    expect(onTrigger).toHaveBeenCalledWith("media_player.office_speakers")
    stop()
    expect(ws.closed).toBe(true)
    expect(sockets).toHaveLength(1)
  })

  it("reconnects after the connection drops", () => {
    jest.useFakeTimers()
    try {
      const sockets: FakeSocket[] = []
      const stop = watchHomeAssistantTriggers({
        url: "ws://x",
        token: "t",
        triggers,
        onTrigger: () => {},
        retryDelaysMs: [100],
        createSocket: () => {
          const s = new FakeSocket()
          sockets.push(s)
          return s
        },
      })
      sockets[0].emit("close")
      jest.advanceTimersByTime(100)
      expect(sockets).toHaveLength(2)
      stop()
    } finally {
      jest.useRealTimers()
    }
  })
})

describe("Home Assistant API location", () => {
  it("uses the Supervisor as an add-on, else a URL and long-lived token", () => {
    expect(homeAssistantApi({ SUPERVISOR_TOKEN: "s" })).toEqual({
      url: "ws://supervisor/core/websocket",
      token: "s",
    })
    expect(
      homeAssistantApi({
        HOME_ASSISTANT_URL: "https://ha.example.com:8123/",
        HOME_ASSISTANT_TOKEN: "t",
      }),
    ).toEqual({ url: "wss://ha.example.com:8123/api/websocket", token: "t" })
    expect(
      homeAssistantApi({ HOME_ASSISTANT_URL: "http://192.0.2.5:8123" }),
    ).toBeUndefined()
    expect(homeAssistantApi({})).toBeUndefined()
  })
})
