import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises"
import path from "node:path"
import { tmpdir } from "node:os"
import type { IDiscoveredDevice } from "playactor/dist/discovery/model"
import type { ICredentials } from "playactor/dist/credentials/model"
import { createPairingQueue } from "../pairing"

const device = (id: string) => ({ id, status: "AWAKE" }) as IDiscoveredDevice
const first = {
  device: device("A"),
  accountId: "AQIDBAUGBwg=",
  pin: "01234567",
}
const second = {
  device: device("B"),
  url: "https://example.invalid",
  pin: "98765432",
}

let directory: string
let file: string
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "pairing-"))
  file = path.join(directory, "credentials.json")
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

it("serializes OAuth and offline registrations and keeps both keys", async () => {
  let active = 0
  const pair = createPairingQueue(file, async ({ device }) => {
    expect(++active).toBe(1)
    await new Promise((resolve) => setImmediate(resolve))
    active--
    return { "user-credential": device.id } as ICredentials
  })
  await Promise.all([pair(first), pair(second)])
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
    A: { "user-credential": "A" },
    B: { "user-credential": "B" },
  })
  expect((await stat(file)).mode & 0o777).toBe(0o600)
  expect(await readdir(directory)).toEqual(["credentials.json"])
})

it("keeps a corrupt store intact and allows retries after a failure", async () => {
  const pair = createPairingQueue(file, async () => ({}) as ICredentials)
  await writeFile(file, "broken")
  await expect(pair(first)).rejects.toThrow()
  expect(await readFile(file, "utf8")).toBe("broken")
  await writeFile(file, "{}")
  await pair(second)
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ B: {} })
})

it("bounds pending requests and resumes after a failed pairing", async () => {
  const pair = createPairingQueue(file, async (request) => {
    if (request === first) throw new Error("timeout")
    return {} as ICredentials
  })
  const a = pair(first)
  const b = pair(second)
  await expect(pair(first)).rejects.toThrow("busy")
  await expect(a).rejects.toThrow("timeout")
  await b
  await pair(second)
})
