// One Remote Play session for several macros, through `reactor session`: it
// reads a command per line and answers each with one `ok ...` or `err ...` line.
// `reactor play` connects and disconnects every time, and the PS5 shows a
// notification for each.
import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { setTimeout as sleep } from "node:timers/promises"

export interface ReactorSession {
  // Plays a built-in macro by name or a macro file by path. Rejects with an
  // Error whose `stderr` is Reactor's output for this play, worded as
  // `reactor play` does ("session failed: ...").
  play(macro: string, timeoutMs: number): Promise<void>
  // False once the console or Reactor ended the session.
  isOpen(): boolean
  close(): Promise<void>
}

const OPEN_TIMEOUT_MS = 60_000
const CLOSE_TIMEOUT_MS = 5_000
// The log has its own pipe, so its last lines can arrive after the result line.
// They say whether Cross was pressed, which decides if a launch is retried.
const LOG_SETTLE_MS = 100

export async function openReactorSession(
  reactor: string,
  config: string,
  idleMs: number,
): Promise<ReactorSession> {
  const child = spawn(
    reactor,
    ["session", "--idle", String(Math.ceil(idleMs / 1000)), "--config", config],
    { stdio: ["pipe", "pipe", "pipe"] },
  )
  let open = true
  let stderr = ""
  let waiting: ((line: string) => void) | undefined

  const ended = new Promise<void>((resolve) => {
    const end = (why: string) => {
      open = false
      waiting?.(`err ${why}`)
      resolve()
    }
    child.once("error", (error) => end(error.message))
    child.once("close", () => end("the session ended"))
  })
  // Writing to a session that just ended: `ended` reports it.
  child.stdin.on("error", () => undefined)
  child.stderr.setEncoding("utf8")
  child.stderr.on("data", (text: string) => (stderr += text))
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (line.startsWith("err session closed")) open = false
    waiting?.(line)
  })

  // The next result line, without its "ok " or "err ".
  function answer(timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        open = false
        child.kill("SIGKILL")
        waiting?.(`err no answer in ${timeoutMs / 1000} s`)
      }, timeoutMs)
      waiting = (line) => {
        waiting = undefined
        clearTimeout(timer)
        if (line.startsWith("ok ")) resolve(line.slice(3))
        else reject(new Error(line.replace(/^err /, "")))
      }
    })
  }

  async function failure(message: string) {
    await sleep(LOG_SETTLE_MS)
    return Object.assign(new Error(message), {
      stderr: `${stderr}\nreactor: session failed: ${message}`,
    })
  }

  try {
    await answer(OPEN_TIMEOUT_MS)
  } catch (error) {
    const { message } = error as Error
    const failed = await failure(
      `connect: ${message.replace(/^connect: /, "")}`,
    )
    open = false
    child.kill("SIGKILL")
    throw failed
  }

  return {
    isOpen: () => open,
    async play(macro, timeoutMs) {
      stderr = ""
      if (!open) throw await failure("the session ended")
      const result = answer(timeoutMs)
      child.stdin.write(`play ${macro}\n`)
      try {
        await result
      } catch (error) {
        // "play: NAME ended early: step 3/6 ..." -> "step 3/6 ..."
        throw await failure(
          (error as Error).message.replace(
            /^(?:play: )?(?:\S+ ended early: )?/,
            "",
          ),
        )
      }
    },
    async close() {
      if (open) child.stdin.end("close\n")
      open = false
      const timer = setTimeout(() => child.kill("SIGKILL"), CLOSE_TIMEOUT_MS)
      await ended
      clearTimeout(timer)
    },
  }
}
