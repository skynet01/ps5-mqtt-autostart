import { afterEach, beforeEach, describe, expect, it } from "@jest/globals"
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import {
  createMinionLauncher,
  resolveAutostartOptions,
} from "../minion-autostart"
import { openReactorSession } from "../reactor-session"
import type { Device } from "../redux/types"

// A pretend Reactor. It logs each run and each command to calls.log, and
// answers the plays from answers.json in order ("ok", or what fails; "drop"
// ends the session as the console does).
const FAKE = `
const fs = require("fs"), path = require("path")
const dir = __dirname
const log = (line) => fs.appendFileSync(path.join(dir, "calls.log"), line + "\\n")
const next = () => {
  const file = path.join(dir, "answers.json")
  const answers = JSON.parse(fs.readFileSync(file, "utf8"))
  const answer = answers.shift() ?? "ok"
  fs.writeFileSync(file, JSON.stringify(answers))
  return answer
}
const [command, sub] = process.argv.slice(2)
if (command === "power") {
  log("power " + sub)
  console.error("reactor: discovery: Awake { app: None }")
  process.exit(0)
}
log("connect")
const refused = path.join(dir, "refuse")
if (fs.existsSync(refused)) {
  console.log("err " + fs.readFileSync(refused, "utf8"))
  process.exit(1)
}
console.log("ok session open (closes after 60 s without a command)")
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  if (line === "close") {
    log("close")
    console.log("ok close")
    process.exit(0)
  }
  const name = path.basename(line.replace(/^play /, ""), ".json")
  log("play " + name)
  const answer = next()
  if (answer === "ok") {
    console.error("reactor: macro maker: step 5/6: found after 2 moves; Cross pressed")
    console.log("ok play played " + name)
    if (fs.existsSync(path.join(dir, "drop-after"))) {
      console.log("err session closed: the console ended the session")
      process.exit(1)
    }
  } else if (answer === "hang") {
    return
  } else {
    console.log("err play: " + name + " ended early: " + answer)
    // The log's pipe can be slower than the result line's.
    setTimeout(() => console.error("reactor: late log line"), 20)
  }
})
`

let dir: string
let reactor: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "fake-reactor-"))
  reactor = path.join(dir, "reactor")
  await writeFile(`${reactor}.js`, FAKE)
  // Not a #! line for Node: its path can have spaces.
  await writeFile(
    reactor,
    `#!/bin/sh\nexec "${process.execPath}" "${reactor}.js" "$@"\n`,
  )
  await chmod(reactor, 0o755)
  await writeFile(path.join(dir, "answers.json"), "[]")
  await writeFile(
    path.join(dir, "credentials.json"),
    JSON.stringify({
      "user:1": {
        registration: {
          "PS5-Mac": "aabbccddeeff",
          "PS5-RegistKey": Buffer.from("1a2b3c4d").toString("hex"),
          "RP-Key": "0".repeat(32),
        },
      },
    }),
  )
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const calls = async () =>
  (await readFile(path.join(dir, "calls.log"), "utf8")).trim().split("\n")
const answers = (list: string[]) =>
  writeFile(path.join(dir, "answers.json"), JSON.stringify(list))

const device = {
  id: "AABBCCDDEEFF",
  name: "PS5-1",
  type: "PS5",
  address: { address: "127.0.0.1", port: 9302 },
} as Device

const launcher = (options: Parameters<typeof resolveAutostartOptions>[0]) =>
  createMinionLauncher(
    reactor,
    path.join(dir, "credentials.json"),
    undefined,
    {
      ...resolveAutostartOptions({ probe_port: 0, ...options }),
      verifyMs: options?.verify_seconds ? 50 : 0,
    },
    path.join(dir, "kept"),
  )
const launch = (options: Parameters<typeof resolveAutostartOptions>[0]) =>
  launcher(options)(
    device,
    () => true,
    () => device,
  )

describe("Autostart over one Remote Play session", () => {
  it("opens the app and goes to the Games tab over one connection", async () => {
    await launch({ verify_seconds: 1, go_to_games: true })
    expect(await calls()).toEqual([
      "power state",
      "connect",
      "play autostart",
      "play games-menu",
      "close",
    ])
  })

  it("disconnects right after the launch when nothing follows", async () => {
    await launch({})
    expect(await calls()).toEqual([
      "power state",
      "connect",
      "play autostart",
      "close",
    ])
  })

  it("connects again when the console ended the session after the launch", async () => {
    await writeFile(path.join(dir, "drop-after"), "")
    await launch({ verify_seconds: 1, go_to_games: true })
    expect(await calls()).toEqual([
      "power state",
      "connect",
      "play autostart",
      "connect",
      "play games-menu",
    ])
  })

  it("doesn't retry a title that isn't there, and disconnects", async () => {
    await answers([
      'step 6/6 select_title: title "X" not found on 20 tiles; Cross not pressed',
    ])
    await expect(launch({})).rejects.toThrow(/title "X" not found/)
    expect((await calls()).slice(1)).toEqual([
      "connect",
      "play autostart",
      "close",
    ])
  })
})

describe("Reactor session", () => {
  it("words a failed play as `reactor play` does, with the late log lines", async () => {
    await answers([
      "step 3/6 select_title: entry 2 not found",
      "step 1/6 circle: the console ended the session (quit)",
    ])
    const session = await openReactorSession(reactor, "config.json", 60_000)
    await expect(session.play("a.json", 5_000)).rejects.toMatchObject({
      stderr: expect.stringMatching(
        /late log line[^]*session failed: step 3\/6 select_title: entry 2 not found$/,
      ),
    })
    await expect(session.play("a.json", 5_000)).rejects.toMatchObject({
      stderr: expect.stringContaining(
        "session failed: step 1/6 circle: the console ended the session",
      ),
    })
    await session.close()
    expect(session.isOpen()).toBe(false)
  })

  it("reports why the console refused the connection", async () => {
    await writeFile(
      path.join(dir, "refuse"),
      "connect: timed out waiting for the session to connect",
    )
    await expect(
      openReactorSession(reactor, "config.json", 60_000),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining(
        "session failed: connect: timed out waiting for the session to connect",
      ),
    })
  })

  it("ends a session that stops answering", async () => {
    await answers(["hang"])
    const session = await openReactorSession(reactor, "config.json", 60_000)
    await expect(session.play("a.json", 100)).rejects.toThrow("no answer")
    expect(session.isOpen()).toBe(false)
    await session.close()
  })

  it("reports a missing Reactor", async () => {
    await expect(
      openReactorSession(path.join(dir, "nope"), "config.json", 60_000),
    ).rejects.toThrow("ENOENT")
  })
})
