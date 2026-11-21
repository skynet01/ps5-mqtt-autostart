import { spawnSync } from "node:child_process"

export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

// Runs a playactor command and SIGKILLs it when `timeout` runs out. The shell
// `exec`s into playactor, so the kill hits playactor itself. shelljs killed
// only its helper and left playactor running, still holding the console's
// Remote Play session, so every retry got "Remote is already in use".
// A killed run reports code 1 with whatever it printed, as before.
export function runCommand(
  command: string,
  { timeout, env }: { timeout: number; env: NodeJS.ProcessEnv },
): RunResult {
  const result = spawnSync("/bin/sh", ["-c", `exec ${command}`], {
    encoding: "utf8",
    timeout,
    killSignal: "SIGKILL",
    env,
    maxBuffer: 16 * 1024 * 1024,
  })
  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  }
}
