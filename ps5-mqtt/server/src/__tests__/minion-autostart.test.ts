import { describe, expect, it, jest } from "@jest/globals"
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { createServer, type AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Device } from "../redux/types"
import {
  playWithRetries,
  buildAutostartMacro,
  createRestartBudget,
  retryableSessionFailure,
  remoteAlreadyInUse,
  describeReactorFailure,
  directRouteMissedSwitch,
  keepFailureScreenshots,
  createMinionAutostart,
  decodePlayactorRegistrationKey,
  probePort,
  resolveAutostartOptions,
  runningGame,
  shouldSkipForGame,
  verifyAction,
  withReactorFeatures,
  STARTUP_GRACE_MS,
} from "../minion-autostart"

const consoleDevice: Device = {
  id: "AABBCCDDEEFF",
  type: "PS5",
  name: "Living room",
  normalizedName: "living_room",
  transitioning: false,
  available: true,
  status: "AWAKE",
  address: { address: "192.0.2.10", port: 9302 },
  systemVersion: "test",
}

describe("PS5Upload Minion at wake", () => {
  it("converts Playactor's wire-encoded registration to Reactor's text format", () => {
    const wireKey = Buffer.from("0123abcd\0\0").toString("hex")
    expect(decodePlayactorRegistrationKey(wireKey)).toBe("0123abcd")
    expect(decodePlayactorRegistrationKey("abc")).toBeUndefined()
    expect(decodePlayactorRegistrationKey("ff")).toBeUndefined()
  })

  it("launches immediately once the enabled console is detected awake", () => {
    const launch = jest
      .fn<
        (
          device: Device,
          stillEnabled: () => boolean,
          current: () => Device,
        ) => Promise<void>
      >()
      .mockResolvedValue(undefined)
    const auto = createMinionAutostart(launch, jest.fn())
    auto.setEnabled(consoleDevice.id, true)
    auto.observe([consoleDevice])
    expect(launch).not.toHaveBeenCalled()

    auto.observe([{ ...consoleDevice, status: "STANDBY" }])
    auto.observe([consoleDevice])
    auto.observe([consoleDevice])
    expect(launch).toHaveBeenCalledTimes(1)
    expect(launch).toHaveBeenCalledWith(
      consoleDevice,
      expect.any(Function),
      expect.any(Function),
    )
  })

  it.each(["disabled", "standby"])(
    "invalidates a pending connection when the console is %s",
    (state) => {
      const launch = jest
        .fn<(device: Device, stillEnabled: () => boolean) => Promise<void>>()
        .mockResolvedValue(undefined)
      const auto = createMinionAutostart(launch, jest.fn())
      const standby: Device = { ...consoleDevice, status: "STANDBY" }
      auto.setEnabled(consoleDevice.id, true)
      auto.observe([standby])
      auto.observe([consoleDevice])
      const stillEnabled = launch.mock.calls[0][1]
      expect(stillEnabled()).toBe(true)
      if (state === "disabled") {
        auto.setEnabled(consoleDevice.id, false)
        auto.setEnabled(consoleDevice.id, true)
      } else {
        auto.observe([standby])
      }
      expect(stillEnabled()).toBe(false)
    },
  )

  it("invalidates old verification and queues only the latest wake", async () => {
    let finish!: () => void
    const first = new Promise<void>((resolve) => {
      finish = resolve
    })
    const launch = jest.fn<
      (device: Device, valid: () => boolean) => Promise<void>
    >(() => first)
    const auto = createMinionAutostart(launch, jest.fn(), Date.now, true)
    const wake = () => {
      auto.observe([{ ...consoleDevice, available: false }])
      auto.observe([consoleDevice])
    }
    wake()
    const valid = launch.mock.calls[0][1]
    wake()
    wake()
    expect(valid()).toBe(false)
    expect(launch).toHaveBeenCalledTimes(1)
    finish()
    await new Promise((resolve) => setImmediate(resolve))
    expect(launch).toHaveBeenCalledTimes(2)
    expect(launch.mock.calls[1][1]()).toBe(true)
    auto.observe([{ ...consoleDevice, transitioning: true }])
    auto.observe([consoleDevice])
    expect(launch.mock.calls[1][1]()).toBe(false)
  })

  it("counts a restart that only missed one check as a wake", () => {
    const launch = jest
      .fn<
        (
          device: Device,
          stillEnabled: () => boolean,
          current: () => Device,
        ) => Promise<void>
      >()
      .mockResolvedValue(undefined)
    const auto = createMinionAutostart(launch, jest.fn())
    auto.setEnabled(consoleDevice.id, true)
    auto.observe([consoleDevice])
    // Still "available" in Home Assistant, but the last check failed.
    auto.observe([{ ...consoleDevice, checkFailures: 1 }])
    expect(launch).not.toHaveBeenCalled()
    auto.observe([{ ...consoleDevice, checkFailures: 0 }])
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it("treats a console first seen awake after start-up as a wake", () => {
    let clock = 1_000
    const launch = jest
      .fn<
        (
          device: Device,
          stillEnabled: () => boolean,
          current: () => Device,
        ) => Promise<void>
      >()
      .mockResolvedValue(undefined)
    const auto = createMinionAutostart(launch, jest.fn(), () => clock)
    auto.setEnabled(consoleDevice.id, true)
    const other = { ...consoleDevice, id: "112233445566" }
    auto.setEnabled(other.id, true)

    // Already on when the add-on started: not a wake.
    auto.observe([consoleDevice])
    expect(launch).not.toHaveBeenCalled()

    // Came online (from rest, off the network) after start-up: a wake, once.
    clock += STARTUP_GRACE_MS
    auto.observe([consoleDevice, other])
    auto.observe([consoleDevice, other])
    expect(launch).toHaveBeenCalledTimes(1)
    expect(launch).toHaveBeenCalledWith(
      other,
      expect.any(Function),
      expect.any(Function),
    )
  })

  it("enables every PS5 it sees when autostart is on in the options", () => {
    const launch = jest
      .fn<
        (
          device: Device,
          stillEnabled: () => boolean,
          current: () => Device,
        ) => Promise<void>
      >()
      .mockResolvedValue(undefined)
    const auto = createMinionAutostart(launch, jest.fn(), Date.now, true)
    auto.observe([{ ...consoleDevice, status: "STANDBY" }])
    auto.observe([consoleDevice])
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it("does not launch for a PS4 or when the toggle is first enabled", () => {
    const launch = jest.fn(async () => {})
    const auto = createMinionAutostart(launch, jest.fn())
    const ps4: Device = { ...consoleDevice, type: "PS4" }
    auto.setEnabled(ps4.id, true)
    auto.observe([{ ...ps4, status: "STANDBY" }])
    auto.observe([ps4])
    auto.setEnabled(consoleDevice.id, false)
    auto.observe([{ ...consoleDevice, status: "STANDBY" }])
    auto.observe([consoleDevice])
    auto.setEnabled(consoleDevice.id, true)
    expect(launch).not.toHaveBeenCalled()
  })
})

describe("Minion port probe", () => {
  it("reports open while a listener accepts and closed once it refuses", async () => {
    const server = createServer((socket) => socket.destroy())
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const { port } = server.address() as AddressInfo

    await expect(probePort("127.0.0.1", port, 1_000)).resolves.toBe("open")

    await new Promise<void>((resolve) => server.close(() => resolve()))
    await expect(probePort("127.0.0.1", port, 1_000)).resolves.toBe("closed")
  })

  it("reports unknown when the host never answers", async () => {
    await expect(probePort("192.0.2.1", 50431, 200)).resolves.toBe("unknown")
  })
})

describe("Autostart options", () => {
  it("defaults to a Ratchet & Clank prefix on Games with the probe on and the game check off", () => {
    expect(resolveAutostartOptions()).toEqual({
      enabled: true,
      title: "Ratchet & Clank",
      readings: [],
      titlePrefix: true,
      tab: "games",
      probePort: 50431,
      delayMs: 0,
      skipIfGameRunning: false,
      goHomeFirst: false,
      verifyMs: 0,
      goToGames: false,
      restartIfPortClosed: false,
    })
  })

  it("reads the dropdown tab, title, port, delay and game options", () => {
    expect(
      resolveAutostartOptions({
        tab: "Media",
        enabled: false,
        title: " PS5Upload Minion ",
        title_match: "Exact",
        probe_port: 9000,
        delay_seconds: 2.5,
        skip_if_game_running: false,
        go_home_first: true,
      }),
    ).toEqual({
      enabled: false,
      title: "PS5Upload Minion",
      readings: ["PSSUpload Minion"],
      titlePrefix: false,
      tab: "media",
      probePort: 9000,
      delayMs: 2500,
      skipIfGameRunning: false,
      goHomeFirst: true,
      verifyMs: 0,
      goToGames: false,
      restartIfPortClosed: false,
    })
  })

  // Reactor's OCR model on its own 720p home-screen captures: the "5" of the
  // small tile label comes back as "S", and Netflix loses letters.
  it.each([
    ["PS5Upload", ["PSSUpload"]],
    ["ps5upload minion", ["psSupload minion"]],
    ["PS5 Tool v0.5", ["PSS Tool v0.S", "PSS Tool v0.5"]],
    ["Netflix", ["Netix"]],
    ["WebKit Autoloader", []],
  ])("also accepts how Reactor misreads %s", (title, readings) => {
    expect(resolveAutostartOptions({ title }).readings).toEqual(readings)
  })

  it("turns the probe off for port 0 and ignores a negative delay", () => {
    const options = resolveAutostartOptions({
      probe_port: 0,
      delay_seconds: -3,
    })
    expect(options.probePort).toBeUndefined()
    expect(options.delayMs).toBe(0)
  })

  it("picks the tab at the switch directly, or through Reactor's menu", () => {
    const titleStep = (steps: object[]) =>
      steps.find((step) => "title" in step && "action" in step)
    const games = buildAutostartMacro(resolveAutostartOptions())
    expect(games.start_delay_ms).toBe(500)
    expect(games.steps.slice(0, 3)).toEqual([
      { button: "circle", wait_ms: 300 },
      { button: "up", wait_ms: 200, repeat: 3 },
      {
        action: "select_title",
        max_moves: 2,
        wait_for_screen: true,
        entries: {
          strip: { x: 0, y: 14, w: 240, h: 14 },
          line: { y: 4, h: 9 },
          gap: 10,
          nth: 1,
        },
      },
    ])
    expect(titleStep(games.steps)).toEqual({
      action: "select_title",
      title: "Ratchet & Clank",
      title_match: "prefix",
      max_moves: 20,
      confirm_ms: 300,
    })

    const options = resolveAutostartOptions({
      tab: "Media",
      title: "PS5Upload Minion",
      title_match: "Exact",
    })
    const direct = buildAutostartMacro(options)
    expect(direct.steps[2]).toMatchObject({ entries: { nth: 2 } })
    const menu = buildAutostartMacro(options, "menu")
    expect(menu.steps[1]).toEqual({ action: "macro", name: "media-menu" })
    expect(titleStep(menu.steps)).toMatchObject({
      title: "PS5Upload Minion",
      readings: ["PSSUpload Minion"],
    })
  })

  it("climbs back to the Media switch before entering the row", () => {
    const { steps } = buildAutostartMacro(
      resolveAutostartOptions({ tab: "Media" }),
      "menu",
    )
    expect(steps.slice(2, 4)).toEqual([
      { button: "up", wait_ms: 200, repeat: 3 },
      { button: "down", wait_ms: 300 },
    ])
  })

  it("falls back to the menu only when the switch was not found", () => {
    expect(
      directRouteMissedSwitch(
        "reactor [+5.0s] session failed: step 3/8 select_title: entry 1 of the row at 0,14 240x14 not found",
      ),
    ).toBe(true)
    expect(
      directRouteMissedSwitch(
        'reactor [+9.0s] session failed: step 7/8 select_title: title "X" not found',
      ),
    ).toBe(false)
  })

  it("reads the label beside the focused tile on both tabs", () => {
    for (const tab of ["Games", "Media"]) {
      const { steps } = buildAutostartMacro(resolveAutostartOptions({ tab }))
      const select = steps.find(
        (step) => "action" in step && step.action === "select_title",
      )
      expect(select).not.toHaveProperty("region")
      expect(steps).not.toContainEqual(
        expect.objectContaining({ button: "left" }),
      )
    }
  })

  it("presses PS then goes Home before the menu when go home first is on", () => {
    const macro = buildAutostartMacro(
      resolveAutostartOptions({ go_home_first: true }),
    )
    expect(macro.steps.slice(0, 3)).toEqual([
      { button: "ps", hold_ms: 150, wait_ms: 1000 },
      { action: "home", wait_ms: 1500 },
      { button: "circle", wait_ms: 300 },
    ])
  })
})

describe("Running game check", () => {
  it("does not restart or navigate after a game starts", () => {
    const options = resolveAutostartOptions({
      go_to_games: true,
      restart_if_port_closed: true,
    })
    const local = runningGame("", {
      ...consoleDevice,
      extras: { "running-app-titleid": "Game" },
    })
    expect(verifyAction("closed", options, local)).toBe("none")
    expect(verifyAction("open", options, "Game")).toBe("none")
  })

  const options = resolveAutostartOptions({ skip_if_game_running: true })

  it("finds a game from discovery or from PSN presence", () => {
    expect(
      runningGame('discovery: Awake { app: Some("PPSA01234") }', consoleDevice),
    ).toBe("PPSA01234")
    expect(runningGame("discovery: Awake { app: None }", consoleDevice)).toBe(
      undefined,
    )
    const playing = {
      ...consoleDevice,
      activity: { titleName: "Ratchet & Clank: Rift Apart" },
    } as Device
    expect(runningGame("discovery: Awake { app: None }", playing)).toBe(
      "Ratchet & Clank: Rift Apart",
    )
  })

  it("skips over a game unless go home first is on and skipping is off", () => {
    expect(shouldSkipForGame(undefined, options)).toBe(false)
    expect(shouldSkipForGame("Game", options)).toBe(true)
    expect(
      shouldSkipForGame("Game", { ...options, skipIfGameRunning: false }),
    ).toBe(true)
    expect(
      shouldSkipForGame("Game", {
        ...options,
        skipIfGameRunning: false,
        goHomeFirst: true,
      }),
    ).toBe(false)
  })
})

describe("Reactor failure message", () => {
  it("keeps the end of Reactor's output on one line and redacts keys", () => {
    const error = Object.assign(new Error("Command failed: reactor play"), {
      stderr:
        'session up\nkey 00112233445566778899aabb\n\nread "WebKit Autoloader v0."\nselect_title: title never shown\n',
    })
    expect(describeReactorFailure(error, 3)).toBe(
      'Reactor play failed: key <redacted> | read "WebKit Autoloader v0." | select_title: title never shown',
    )
    expect(describeReactorFailure(new Error("boom"))).toBe(
      "Reactor play failed: boom",
    )
  })
})

describe("Reactor title-not-found message", () => {
  it("lists the titles it read and leaves out chiaki's session lines", () => {
    const stderr = [
      'reactor [+7.0s] step 4/5: select title "My App": tile 0: read "All Apps" [press -, settle -]',
      'reactor [+8.0s] step 4/5: select title "My App": tile 1: read "PSSUpload Minion" [press 150 ms]',
      'reactor [+9.0s] step 4/5: select title "My App": tile 2: read "App Library" [press 150 ms]',
      ...Array.from({ length: 8 }, () => "[chiaki I] Ctrl stopped"),
      'reactor [+9.9s] session failed: step 4/5 select_title: title "My App" not found: reached the end of the row after 3 moves; Cross not pressed',
    ].join("\n")
    const message = describeReactorFailure({ stderr }, 1)
    expect(message).toContain(
      'Titles read: "All Apps", "PSSUpload Minion", "App Library"',
    )
    expect(message).toContain("reached the end of the row")
    expect(message).not.toContain("chiaki")
  })

  it("keeps chiaki's lines when there is nothing else", () => {
    expect(describeReactorFailure({ stderr: "[chiaki I] Ctrl stopped" })).toBe(
      "Reactor play failed: [chiaki I] Ctrl stopped",
    )
  })
})

describe("Failure screenshots", () => {
  it("copies Reactor's saved frames and keeps only the newest", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "shots-test-"))
    try {
      const run = path.join(root, "run")
      const dest = path.join(root, "kept")
      mkdirSync(path.join(run, "screenshots"), { recursive: true })
      mkdirSync(dest)
      for (const [name, age] of [
        ["old-1.png", 300],
        ["old-2.png", 200],
      ] as const) {
        writeFileSync(path.join(dest, name), "x")
        const t = Date.now() / 1000 - age
        utimesSync(path.join(dest, name), t, t)
      }
      writeFileSync(path.join(run, "screenshots", "step6-refused-1.png"), "x")
      writeFileSync(path.join(run, "screenshots", "step6-refused-1.h264"), "x")

      await expect(keepFailureScreenshots(run, dest, 2)).resolves.toEqual([
        "step6-refused-1.png",
      ])
      expect(readdirSync(dest).sort()).toEqual([
        "old-2.png",
        "step6-refused-1.png",
      ])
      await expect(
        keepFailureScreenshots(path.join(root, "none"), dest),
      ).resolves.toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("After launch", () => {
  it("is off by default and reads the wait and both switches", () => {
    const off = resolveAutostartOptions()
    expect([off.verifyMs, off.goToGames, off.restartIfPortClosed]).toEqual([
      0,
      false,
      false,
    ])
    const on = resolveAutostartOptions({
      verify_seconds: 20,
      go_to_games: true,
      restart_if_port_closed: true,
    })
    expect([on.verifyMs, on.goToGames, on.restartIfPortClosed]).toEqual([
      20000,
      true,
      true,
    ])
    expect(resolveAutostartOptions({ verify_seconds: -1 }).verifyMs).toBe(0)
  })

  it("acts only on the switches that are on", () => {
    const both = resolveAutostartOptions({
      go_to_games: true,
      restart_if_port_closed: true,
    })
    expect(verifyAction("open", both)).toBe("games")
    expect(verifyAction("closed", both)).toBe("restart")
    expect(verifyAction("unknown", both)).toBe("none")
    expect(verifyAction(undefined, both)).toBe("games")

    const gamesOnly = resolveAutostartOptions({ go_to_games: true })
    expect(verifyAction("closed", gamesOnly)).toBe("none")
    const restartOnly = resolveAutostartOptions({
      restart_if_port_closed: true,
    })
    expect(verifyAction("open", restartOnly)).toBe("none")
    expect(verifyAction("closed", restartOnly)).toBe("restart")
  })

  it("allows only a few restarts per window", () => {
    let clock = 0
    const budget = createRestartBudget(2, 1000, () => clock)
    expect(budget.take()).toBe(true)
    expect(budget.take()).toBe(true)
    expect(budget.take()).toBe(false)
    clock = 1000
    expect(budget.take()).toBe(true)
  })
})

describe("Early session end", () => {
  it("retries a Takion init timeout only before Cross", () => {
    const ack = "[chiaki E] Takion failed to receive init ack"
    const timeout =
      "reactor [+40.0s] session failed: connect: timed out waiting for the session to connect"
    const stderr = [
      ack,
      "[chiaki I] StreamConnection completed successfully",
      timeout,
    ].join("\n")
    expect(retryableSessionFailure(stderr)).toBe(true)
    expect(retryableSessionFailure("Cross pressed\n" + stderr)).toBe(false)
    expect(retryableSessionFailure(ack)).toBe(false)
    expect(retryableSessionFailure(timeout)).toBe(false)
    expect(describeReactorFailure({ stderr })).toContain("UDP")
  })
  it("retries when the console ended Remote Play before any Cross", () => {
    const ended =
      "reactor [+7.7s] step 3/12: select image cc-home-icon: tile 1: no frame (session ended) | reactor [+7.7s] session failed: step 3/12 select_title: the console ended the session (Remote has disconnected)"
    expect(retryableSessionFailure(ended)).toBe(true)
    expect(
      retryableSessionFailure(
        "step 5/7: select entry 2: found; Cross pressed | session failed: step 6/7 select_title: the console ended the session",
      ),
    ).toBe(false)
    expect(
      retryableSessionFailure(
        'session failed: step 6/7 select_title: title "X" not found',
      ),
    ).toBe(false)
  })
})

describe("Reactor features", () => {
  it("falls back to exact matching when Reactor lacks title_match", () => {
    const options = resolveAutostartOptions({ title: "My App" })
    expect(options.titlePrefix).toBe(true)
    const exact = withReactorFeatures(options, false)
    expect(exact.titlePrefix).toBe(false)
    const select = buildAutostartMacro(exact).steps.find(
      (step) => "title" in step,
    )
    expect(select).not.toHaveProperty("title_match")
    expect(withReactorFeatures(options, true)).toBe(options)
  })
})

describe("remoteAlreadyInUse", () => {
  it("tells a session the PS5 still holds", () => {
    expect(
      remoteAlreadyInUse(
        "[chiaki E] Reported Application Reason: 0x80108b10 (Remote is already in use)",
      ),
    ).toBe(true)
    expect(remoteAlreadyInUse("Takion failed to receive init ack")).toBe(false)
  })
})

describe("wake retries", () => {
  const busy = "Remote is already in use"
  const missed = "session failed: step 3/8 select_title: entry 1 not found"
  const timeout =
    "Takion failed to receive init ack session failed: connect: timed out waiting for the session to connect"
  function simulate(errors: string[], change = () => {}, duration = 0) {
    let clock = 0
    let enabled = true
    let game: string | undefined
    const routes: string[] = []
    const delays: number[] = []
    const run = () =>
      playWithRetries(
        "test",
        async (route) => {
          routes.push(route)
          clock += duration
          const stderr = errors.shift()
          if (stderr) throw Object.assign(new Error("play"), { stderr })
        },
        () =>
          enabled &&
          !shouldSkipForGame(game, {
            ...resolveAutostartOptions({}),
            skipIfGameRunning: true,
            goHomeFirst: false,
          }),
        async (ms) => {
          clock += ms
          delays.push(ms)
          change()
        },
        () => clock,
      )
    return {
      run,
      routes,
      delays,
      disable: () => {
        enabled = false
      },
      startGame: () => {
        game = "test"
      },
    }
  }
  it.each(["disable", "startGame"] as const)(
    "cancels after %s during backoff",
    async (action) => {
      const test = simulate([timeout], () => test[action]())
      expect(await test.run()).toBe(false)
      expect(test.delays).toEqual([5000])
      expect(test.routes).toEqual(["direct"])
    },
  )
  it("tries the menu after two misses and keeps that route while busy", async () => {
    const test = simulate([missed, missed, busy])
    expect(await test.run()).toBe(true)
    expect(test.routes).toEqual(["direct", "direct", "menu", "menu"])
    expect(test.delays).toEqual([9000, 9000, 5000])
  })
  it.each([busy, missed, timeout])(
    "stops after Cross even with %s",
    async (error) => {
      const test = simulate(["Cross pressed\n" + error])
      await expect(test.run()).rejects.toThrow("play")
      expect(test.delays).toEqual([])
    },
  )
  it("does not schedule retries beyond the window", async () => {
    const test = simulate(Array(10).fill(busy), undefined, 1000)
    await expect(test.run()).rejects.toThrow("play")
    expect(test.delays).toHaveLength(4)
  })
  it("allows one retry after a slow first timeout", async () => {
    const test = simulate([timeout, timeout], undefined, 40000)
    await expect(test.run()).rejects.toThrow("play")
    expect(test.delays).toEqual([5000])
  })
})
