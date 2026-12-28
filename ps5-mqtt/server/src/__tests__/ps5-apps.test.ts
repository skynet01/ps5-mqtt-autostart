import type MQTT from "async-mqtt"

import { createPs5Apps } from "../ps5-apps"
import type { AppsState, Ps5Helper } from "../ps5-helper"
import type { Device } from "../redux/types"

const ps5 = (changes: Partial<Device> = {}): Device => ({
  id: "E86E3A02C5E5",
  name: "PS5",
  normalizedName: "ps5",
  type: "PS5",
  status: "AWAKE",
  available: true,
  transitioning: false,
  systemVersion: "",
  address: { address: "192.168.1.160", port: 9302 },
  ...changes,
})

const playing = (id: string, name: string) =>
  ps5({ extras: { "running-app-titleid": id, "running-app-name": name } })

const ASTRO = { title_id: "PPSA21567", name: "ASTRO BOT" }
const MUSIC = { title_id: "PPSA01411", name: "Music" }

const listReply = (
  running: typeof ASTRO | null,
  others: (typeof ASTRO)[] = [],
) => ({
  ok: true,
  running,
  apps: [...(running ? [running] : []), ...others].map((app) => ({
    ...app,
    kind: "app",
  })),
})

function setup() {
  const published: AppsState[] = []
  const mqtt = {
    on: jest.fn(),
    publish: jest.fn((topic: string, value: string) => {
      if (topic.endsWith("/apps")) published.push(JSON.parse(value))
      return Promise.resolve()
    }),
  }
  const helper = {
    list: jest.fn().mockResolvedValue(listReply(null)),
    close: jest.fn().mockResolvedValue({ ok: true, closed: ASTRO.title_id }),
    launch: jest.fn().mockResolvedValue({ ok: true }),
  }
  const logError = jest.fn()
  const apps = createPs5Apps({
    mqtt: mqtt as unknown as MQTT.AsyncClient,
    discoveryTopic: "homeassistant",
    helper: helper as unknown as Ps5Helper,
    logError,
  })
  // publishRetained sends the newest value once the last publish settles.
  const observe = async (device: Device) => {
    apps.observe([device])
    await new Promise((resolve) => setImmediate(resolve))
  }
  const handle = async (device: Device, command: string, data = "") => {
    await apps.handle(device, command, data)
    await new Promise((resolve) => setImmediate(resolve))
  }
  const shown = () => published[published.length - 1]
  return { published, helper, logError, observe, handle, shown }
}

describe("the Running app sensor", () => {
  it("doesn't keep saying none after the PS5 wakes", async () => {
    const { observe, shown, helper } = setup()
    await observe(ps5({ status: "STANDBY" }))
    expect(shown()).toEqual({ state: "none", title_id: null, apps: [] })
    await observe(ps5())
    expect(shown()).toEqual({ state: null, title_id: null, apps: [] })
    expect(helper.list).not.toHaveBeenCalled()
  })

  it("follows what the status check reports, without asking the helper", async () => {
    const { observe, shown, published, helper } = setup()
    await observe(playing("PPSA21567_00", "ASTRO BOT"))
    expect(shown()).toEqual({
      state: "ASTRO BOT",
      title_id: "PPSA21567",
      apps: [ASTRO],
    })
    await observe(playing("PPSA01411", "Music"))
    expect(shown()?.state).toBe("Music")
    await observe(ps5({ extras: {} }))
    expect(shown()?.state).toBeNull()
    await observe(ps5({ extras: {} }))
    expect(published).toHaveLength(3)
    expect(helper.list).not.toHaveBeenCalled()
  })

  it("keeps the helper's answer when the status check has nothing newer", async () => {
    const { observe, handle, shown, helper } = setup()
    await observe(ps5())
    helper.list.mockResolvedValue(listReply(ASTRO, [MUSIC]))
    await handle(ps5(), "refresh_apps")
    await observe(playing(ASTRO.title_id, ASTRO.name))
    expect(shown()?.apps).toEqual([ASTRO, MUSIC])

    // Closed through the helper: the report disappears a check later.
    helper.list.mockResolvedValue(listReply(null))
    await handle(playing(ASTRO.title_id, ASTRO.name), "close_game")
    await observe(ps5({ extras: {} }))
    expect(shown()?.state).toBe("none")
  })

  it("is unknown again after the PS5 was unreachable", async () => {
    const { observe, handle, shown, helper } = setup()
    await observe(ps5())
    helper.list.mockResolvedValue(listReply(ASTRO))
    await handle(ps5(), "refresh_apps")
    expect(shown()?.state).toBe("ASTRO BOT")
    await observe(ps5({ status: "UNKNOWN", available: false }))
    await observe(ps5())
    expect(shown()?.state).toBeNull()
  })

  it("drops an answer that arrives after the PS5 went to rest mode", async () => {
    const { observe, handle, shown, helper } = setup()
    await observe(ps5())
    helper.list.mockImplementation(async (_: string, check: () => void) => {
      check()
      await observe(ps5({ status: "STANDBY" }))
      return listReply(ASTRO)
    })
    await handle(ps5(), "refresh_apps")
    expect(helper.list).toHaveBeenCalledTimes(2)
    expect(shown()?.state).toBe("none")
  })
})

describe("a status check that changes while the helper answers", () => {
  it("asks again instead of showing the older reply", async () => {
    const { observe, handle, shown, helper } = setup()
    await observe(playing(ASTRO.title_id, ASTRO.name))
    helper.list
      .mockImplementationOnce(async () => {
        await observe(playing(MUSIC.title_id, MUSIC.name))
        return listReply(ASTRO)
      })
      .mockResolvedValue(listReply(MUSIC, [ASTRO]))
    await handle(playing(ASTRO.title_id, ASTRO.name), "refresh_apps")
    expect(helper.list).toHaveBeenCalledTimes(2)
    expect(shown()).toMatchObject({ state: "Music", apps: [MUSIC, ASTRO] })
  })

  it("keeps the status check's app when it changes both times", async () => {
    const { observe, handle, shown, helper } = setup()
    await observe(playing(ASTRO.title_id, ASTRO.name))
    helper.list
      .mockImplementationOnce(async () => {
        await observe(playing(MUSIC.title_id, MUSIC.name))
        return listReply(ASTRO)
      })
      .mockImplementationOnce(async () => {
        await observe(playing(ASTRO.title_id, ASTRO.name))
        return listReply(MUSIC)
      })
    await handle(playing(ASTRO.title_id, ASTRO.name), "refresh_apps")
    expect(helper.list).toHaveBeenCalledTimes(2)
    expect(shown()?.state).toBe("ASTRO BOT")
  })

  it("drops a reply from before rest mode, also when awake again", async () => {
    const { observe, handle, shown, helper } = setup()
    await observe(ps5())
    helper.list
      .mockImplementationOnce(async () => {
        await observe(ps5({ status: "STANDBY" }))
        await observe(ps5())
        return listReply(ASTRO)
      })
      .mockResolvedValue(listReply(null))
    await handle(ps5(), "refresh_apps")
    expect(shown()?.state).toBe("none")
  })
})

describe("a name or title id that arrives later", () => {
  it("adds the name", async () => {
    const { observe, shown } = setup()
    await observe(ps5({ extras: { "running-app-titleid": "PPSA21567" } }))
    expect(shown()?.state).toBe("PPSA21567")
    await observe(playing(ASTRO.title_id, ASTRO.name))
    expect(shown()).toEqual({
      state: "ASTRO BOT",
      title_id: "PPSA21567",
      apps: [ASTRO],
    })
  })

  it("adds the title id", async () => {
    const { observe, shown } = setup()
    await observe(ps5({ extras: { "running-app-name": "ASTRO BOT" } }))
    expect(shown()?.title_id).toBeNull()
    await observe(playing(ASTRO.title_id, ASTRO.name))
    expect(shown()?.title_id).toBe("PPSA21567")
  })
})

describe("helper commands", () => {
  it("passes a check that stops a queued command after rest mode", async () => {
    const { observe, handle, helper, logError } = setup()
    await observe(ps5())
    helper.close.mockImplementation(async (_: string, check: () => void) => {
      check()
      await observe(ps5({ status: "STANDBY" }))
      expect(check).toThrow("isn't awake")
      return { ok: true }
    })
    helper.list.mockImplementation((_: string, check: () => void) => {
      check()
      return Promise.resolve(listReply(null))
    })
    await handle(ps5(), "close_game")
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining("isn't awake"),
    )
  })

  it.each([
    ["in rest mode", ps5({ status: "STANDBY" })],
    ["unreachable", ps5({ status: "UNKNOWN", available: false })],
  ])("sends nothing to a PS5 %s", async (_, device) => {
    const { observe, handle, helper, logError } = setup()
    await observe(device)
    await handle(device, "open_app", ASTRO.title_id)
    await handle(device, "close_game")
    await handle(device, "refresh_apps")
    for (const command of Object.values(helper))
      expect(command).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledTimes(3)
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining("isn't awake"),
    )
  })

  it("logs a close that didn't work and shows what still runs", async () => {
    const { observe, handle, shown, helper, logError } = setup()
    await observe(ps5())
    helper.close.mockResolvedValue({
      ok: false,
      error: "PPSA21567 is still open after 5 seconds",
    })
    helper.list.mockResolvedValue(listReply(ASTRO))
    await handle(ps5(), "close_game")
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining("still open after 5 seconds"),
    )
    expect(shown()?.state).toBe("ASTRO BOT")
  })
})
