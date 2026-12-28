import { expectSaga } from "redux-saga-test-plan"
import * as matchers from "redux-saga-test-plan/matchers"

import { MQTT_CLIENT, SETTINGS } from "../../../services"
import { registerDevice as register } from "../../action-creators"
import type { Device } from "../../types"
import { registerDevice } from "../register-device"

describe("the Rest mode button", () => {
  const topic = "homeassistant/button/mock-id-1/rest_mode/config"

  async function published(type: Device["type"], turnOffFully: boolean) {
    const mqtt = {
      on: jest.fn(),
      publish: jest.fn().mockResolvedValue(undefined),
      subscribe: jest.fn().mockResolvedValue(undefined),
    }
    const device: Device = {
      address: { address: "192.168.0.10", port: 80 },
      available: true,
      id: "mock-id-1",
      name: "mock",
      normalizedName: "mock",
      status: "AWAKE",
      systemVersion: "",
      transitioning: false,
      type,
    }
    await expectSaga(registerDevice, register(device))
      .provide([
        [matchers.getContext(MQTT_CLIENT), mqtt],
        [
          matchers.getContext(SETTINGS),
          { discoveryTopic: "homeassistant", turnOffFully },
        ],
      ])
      .silentRun(50)
    return mqtt.publish.mock.calls.find(([to]) => to === topic)?.[1] as string
  }

  test("is added to a PS5 when Turn off is set", async () => {
    expect(JSON.parse(await published("PS5", true))).toMatchObject({
      command_topic: "ps5-mqtt/mock-id-1/set/rest_mode",
    })
  })

  test("is removed for Rest mode, and never added to a PS4", async () => {
    expect(await published("PS5", false)).toBe("")
    expect(await published("PS4", true)).toBe("")
  })
})
