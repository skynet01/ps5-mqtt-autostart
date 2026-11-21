import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { runCommand } from "../run"

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe("runCommand", () => {
  it("returns the exit code and output", () => {
    expect(
      runCommand("sh -c 'echo out; echo err >&2; exit 3'", {
        timeout: 5000,
        env: process.env,
      }),
    ).toEqual({ code: 3, stdout: "out\n", stderr: "err\n" })
  })

  it("kills the command itself on timeout instead of orphaning it", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "run-test-"))
    const pidFile = path.join(dir, "pid")
    try {
      const script = `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`
      const result = runCommand(`node -e '${script}'`, {
        timeout: 1500,
        env: process.env,
      })
      expect(result.code).toBe(1)
      const pid = Number(readFileSync(pidFile, "utf8"))
      expect(isRunning(pid)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
