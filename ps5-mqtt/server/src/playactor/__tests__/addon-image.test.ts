import { readFileSync } from "fs"
import path from "path"

// https://github.com/FunkeyFlo/ps5-mqtt/issues/719
// The add-on must run the playactor version this server is written for: the
// standby retry matches playactor's error text, which changes between versions.
test("the add-on image runs the server's own playactor, not a global install", () => {
  const dockerfile = readFileSync(
    path.resolve(__dirname, "../../../../../add-ons/common/Dockerfile"),
    "utf8",
  )

  expect(dockerfile).not.toMatch(/npm (i|install|add)\b.*\bplayactor\b/)
  expect(dockerfile).toContain(
    'ENV PATH="/app/ps5-mqtt/server/node_modules/.bin:${PATH}"',
  )
})

// The fork patches its pinned CLI to skip Remote Play login on standby.
test.each(["add-ons/ps5-mqtt/Dockerfile", "docker/Dockerfile"])(
  "%s keeps the patched standby CLI on PATH",
  (file) => {
    const dockerfile = readFileSync(
      path.resolve(__dirname, "../../../../..", file),
      "utf8",
    )
    expect(dockerfile).toContain("RUN npm i -g playactor@0.4.1\n")
    expect(dockerfile).toContain("RUN sh /opt/ps5-mqtt-standby-patch.sh")
    expect(dockerfile).not.toContain(
      'ENV PATH="/app/ps5-mqtt/server/node_modules/.bin:',
    )
  },
)
