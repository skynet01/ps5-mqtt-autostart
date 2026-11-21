import { describe, expect, it, jest } from "@jest/globals"
import type { Device } from "../redux/types"
import {
  createMinionAutostart,
  decodePlayactorRegistrationKey,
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
      .fn<(device: Device, stillEnabled: () => boolean) => Promise<void>>()
      .mockResolvedValue(undefined)
    const auto = createMinionAutostart(launch, jest.fn())
    auto.setEnabled(consoleDevice.id, true)
    auto.observe([consoleDevice])
    expect(launch).not.toHaveBeenCalled()

    auto.observe([{ ...consoleDevice, status: "STANDBY" }])
    auto.observe([consoleDevice])
    auto.observe([consoleDevice])
    expect(launch).toHaveBeenCalledTimes(1)
    expect(launch).toHaveBeenCalledWith(consoleDevice, expect.any(Function))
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
