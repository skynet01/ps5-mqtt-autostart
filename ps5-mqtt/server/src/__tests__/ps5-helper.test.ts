import { afterEach, describe, expect, it } from "@jest/globals"
import * as net from "net"

import {
  TOKEN_MARKER,
  appsState,
  createPs5Helper,
  helperEntities,
  isTitleId,
  patchToken,
} from "../ps5-helper"
import type { Playstation } from "../device"

const ELF = Buffer.concat([
  Buffer.from("\x7fELF....", "latin1"),
  Buffer.from(TOKEN_MARKER + "0".repeat(32), "latin1"),
  Buffer.from("....", "latin1"),
])
const TOKEN = "0123456789abcdef0123456789abcdef"

const servers: net.Server[] = []
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => new Promise((r) => s.close(() => r(null)))),
  )
})

function listen(handler: (socket: net.Socket) => void): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer(handler)
    servers.push(server)
    server.listen(0, "127.0.0.1", () =>
      resolve((server.address() as net.AddressInfo).port),
    )
  })
}

// A pretend PS5: an ELF loader that starts the helper on helperPort once it
// gets a file with the right token in it.
async function fakePs5(answer: (command: string) => object) {
  const received: Buffer[] = []
  const commands: string[] = []
  let helperPort = 0
  const startHelper = async (token: string) => {
    const server = net.createServer((socket) => {
      let line = ""
      socket.on("data", (chunk) => {
        line += chunk.toString()
        if (!line.includes("\n")) return
        const [got, ...rest] = line.trim().split(" ")
        const command = rest.join(" ")
        if (got !== token) {
          socket.end(JSON.stringify({ ok: false, error: "wrong token" }) + "\n")
          return
        }
        commands.push(command)
        socket.end(JSON.stringify(answer(command)) + "\n")
      })
    })
    servers.push(server)
    await new Promise((r) =>
      server.listen(helperPort, "127.0.0.1", () => r(null)),
    )
  }
  // Reserve a port for the helper, free until the loader starts it.
  helperPort = await listen(() => undefined)
  await new Promise((r) => servers.pop()!.close(() => r(null)))
  const loaderPort = await listen((socket) => {
    const chunks: Buffer[] = []
    socket.on("data", (c) => chunks.push(c as Buffer))
    socket.on("end", () => {
      const elf = Buffer.concat(chunks)
      received.push(elf)
      const at = elf.indexOf(TOKEN_MARKER) + TOKEN_MARKER.length
      void startHelper(elf.subarray(at, at + 32).toString("latin1"))
    })
  })
  return { loaderPort, helperPort, received, commands }
}

describe("PS5 helper", () => {
  it("knows title ids", () => {
    expect(isTitleId("PPSA21567")).toBe(true)
    expect(isTitleId("CUSA00001")).toBe(true)
    expect(isTitleId("ppsa21567")).toBe(false)
    expect(isTitleId("PPSA2156")).toBe(false)
    expect(isTitleId("PPSA21567; reboot")).toBe(false)
  })

  it("writes the token after the marker, once", () => {
    const patched = patchToken(ELF, TOKEN)
    expect(patched.toString("latin1")).toContain(TOKEN_MARKER + TOKEN)
    expect(patched.length).toBe(ELF.length)
    expect(ELF.toString("latin1")).toContain("0".repeat(32))
    expect(() => patchToken(Buffer.from("no marker"), TOKEN)).toThrow()
    expect(() => patchToken(ELF, "short")).toThrow()
  })

  it("sends the helper when it isn't running, then asks it", async () => {
    const ps5 = await fakePs5((command) =>
      command === "list"
        ? {
            ok: true,
            running: { title_id: "PPSA21567", name: "ASTRO BOT" },
            apps: [],
          }
        : { ok: true },
    )
    const helper = createPs5Helper({
      elf: ELF,
      token: TOKEN,
      helperPort: ps5.helperPort,
      loaderPort: ps5.loaderPort,
    })
    const reply = await helper.list("127.0.0.1")
    expect(reply).toMatchObject({ ok: true, running: { name: "ASTRO BOT" } })
    expect(ps5.received).toHaveLength(1)
    expect(ps5.received[0].toString("latin1")).toContain(TOKEN)
    // Running now: no second copy.
    await helper.close("127.0.0.1")
    await helper.launch("127.0.0.1", "PPSA01411")
    expect(ps5.received).toHaveLength(1)
    expect(ps5.commands).toEqual(["list", "close", "launch PPSA01411"])
  })

  it("checks again before each queued command and before sending the helper", async () => {
    const ps5 = await fakePs5(() => ({ ok: true, running: null, apps: [] }))
    const helper = createPs5Helper({
      elf: ELF,
      token: TOKEN,
      helperPort: ps5.helperPort,
      loaderPort: ps5.loaderPort,
    })
    let awake = true
    const check = () => {
      if (!awake) throw new Error("not awake")
    }
    // Refused while asking: the helper isn't sent to a console gone to rest.
    let calls = 0
    await expect(
      helper.list("127.0.0.1", () => {
        if (++calls > 1) throw new Error("not awake")
      }),
    ).rejects.toThrow("not awake")
    expect(ps5.received).toHaveLength(0)

    const first = helper.list("127.0.0.1", check).then(() => {
      awake = false
    })
    const queued = helper.close("127.0.0.1", check)
    await first
    await expect(queued).rejects.toThrow("not awake")
    expect(ps5.commands).toEqual(["list"])
  })

  it("sends nothing when the PS5 goes to rest mode while connecting", async () => {
    const ps5 = await fakePs5(() => ({ ok: true }))
    const helper = createPs5Helper({
      elf: ELF,
      token: TOKEN,
      helperPort: ps5.helperPort,
      loaderPort: ps5.loaderPort,
    })
    // Calls: before asking (refused), before connecting to the loader, then
    // once connected to it.
    let calls = 0
    await expect(
      helper.close("127.0.0.1", () => {
        if (++calls > 2) throw new Error("not awake")
      }),
    ).rejects.toThrow(/^not awake$/)
    expect(ps5.received.filter((data) => data.length)).toHaveLength(0)
    expect(ps5.commands).toEqual([])
  })

  it("refuses to send anything but a title id to open", async () => {
    const helper = createPs5Helper({ elf: ELF, token: TOKEN })
    await expect(helper.launch("127.0.0.1", "PPSA1; quit")).rejects.toThrow(
      "isn't a title id",
    )
  })

  it("says so when the console has no ELF loader", async () => {
    const closed = await listen(() => undefined)
    await new Promise((r) => servers.pop()!.close(() => r(null)))
    const helper = createPs5Helper({
      elf: ELF,
      token: TOKEN,
      helperPort: closed,
      loaderPort: closed,
    })
    await expect(helper.list("127.0.0.1")).rejects.toThrow("ELF loader")
  })

  it("shows the running app and only real apps", () => {
    expect(
      appsState({
        ok: true,
        running: { title_id: "PPSA99515", name: "Emby5" },
        apps: [
          {
            pid: 116,
            app_id: 24586,
            title_id: "PPSA99515",
            name: "Emby5",
            kind: "app",
            game: true,
          },
          {
            pid: 58,
            app_id: 7,
            title_id: "NPXS40087",
            name: "SceShellUI",
            kind: "system",
            game: false,
          },
        ],
      }),
    ).toEqual({
      state: "Emby5",
      title_id: "PPSA99515",
      apps: [{ title_id: "PPSA99515", name: "Emby5" }],
    })
    expect(appsState({ ok: true, running: null, apps: [] }).state).toBe("none")
  })

  it("makes four Home Assistant entities per console", () => {
    const device = {
      id: "E86E3A02C5E5",
      name: "PS5-339",
      type: "PS5",
      address: { address: "192.168.1.160", port: 9302 },
      systemVersion: "",
      transitioning: false,
    } as Playstation
    const entities = helperEntities("homeassistant", device)
    expect(entities.map(([topic]) => topic)).toEqual([
      "homeassistant/sensor/E86E3A02C5E5/running_app/config",
      "homeassistant/button/E86E3A02C5E5/close_game/config",
      "homeassistant/button/E86E3A02C5E5/refresh_apps/config",
      "homeassistant/text/E86E3A02C5E5/open_app/config",
    ])
  })
})
