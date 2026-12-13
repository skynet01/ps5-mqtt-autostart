import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Worker } from "node:worker_threads"
import type { ICredentials } from "playactor/dist/credentials/model"
import type { IDiscoveredDevice } from "playactor/dist/discovery/model"

export type PairRequest = { device: IDiscoveredDevice; pin: string } & (
  { accountId: string } | { url: string }
)

// Playactor 0.4.1 leaves its UDP socket open after registration timeouts.
// Isolate each attempt so every exit releases the socket and its listeners.
async function requestCredentials(request: PairRequest): Promise<ICredentials> {
  const worker = new Worker(path.join(__dirname, "pair-worker.js"), {
    workerData: request,
  })
  let timer: NodeJS.Timeout | undefined
  try {
    return await new Promise<ICredentials>((resolve, reject) => {
      const fail = () => reject(new Error("Remote Play pairing failed"))
      timer = setTimeout(fail, 90000)
      worker.once("error", fail)
      worker.once("exit", fail)
      worker.once("message", (credentials) =>
        credentials ? resolve(credentials) : fail(),
      )
    })
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}

async function save(file: string, id: string, credentials: ICredentials) {
  const raw = await readFile(file, "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error
      return "{}"
    },
  )
  const previous = JSON.parse(raw)
  if (!previous || typeof previous !== "object" || Array.isArray(previous))
    throw new Error("Invalid Remote Play credential file")
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = file + "." + randomUUID() + ".tmp"
  try {
    await writeFile(temp, JSON.stringify({ ...previous, [id]: credentials }), {
      mode: 0o600,
      flag: "wx",
    })
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true })
  }
}

// Both pairing methods bind the same port and update the same file.
export function createPairingQueue(
  file: string,
  register = requestCredentials,
) {
  let tail = Promise.resolve()
  let queued = 0
  return (request: PairRequest) => {
    // One active request plus one waiting. Do not hold an unbounded backlog of PINs.
    if (queued >= 2)
      return Promise.reject(new Error("Pairing busy. Try again shortly."))
    queued++
    const result = tail
      .then(async () => {
        if (request.device.status !== "AWAKE")
          throw new Error("Wake the console before pairing")
        const credentials = await register(request)
        await save(file, request.device.id, credentials)
      })
      .finally(() => {
        queued--
      })
    tail = result.catch(() => {})
    return result
  }
}
