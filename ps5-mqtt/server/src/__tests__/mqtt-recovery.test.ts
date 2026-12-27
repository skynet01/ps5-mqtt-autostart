import { EventEmitter } from "node:events"
import { runSaga, stdChannel } from "redux-saga"
import saga from "../redux/saga"

function start() {
  const channel = stdChannel()
  const mqtt = Object.assign(new EventEmitter(), {
    connected: true,
    publish: jest.fn().mockResolvedValue({}),
  })
  const dispatch = jest.fn((action) => channel.put(action))
  const check = jest.fn().mockResolvedValue({ status: "AWAKE" })
  const device = {
    id: "ps5",
    address: { address: "192.0.2.10" },
    available: true,
    status: "AWAKE",
  }
  const task = runSaga(
    {
      channel,
      dispatch,
      getState: () => ({ devices: { ps5: device }, accounts: {} }),
      context: {
        MQTT: mqtt,
        SETTINGS: { checkDevicesInterval: 50 },
        PLAYACTOR_CLIENT: { check },
      },
    },
    saga,
  )
  return { channel, mqtt, task, check }
}

test("a rejected publish leaves workers running and reconnect sends only the latest state", async () => {
  const { channel, mqtt, task } = start()
  try {
    mqtt.publish.mockRejectedValueOnce(new Error("disconnected"))
    const update = (status: string) =>
      channel.put({
        type: "UPDATE_HOME_ASSISTANT",
        payload: { id: "test", status },
      })
    update("AWAKE")
    await new Promise((resolve) => setImmediate(resolve))
    expect(task.isRunning()).toBe(true)
    mqtt.connected = false
    update("AWAKE")
    update("STANDBY")
    expect(mqtt.publish).toHaveBeenCalledTimes(1)
    mqtt.connected = true
    mqtt.emit("connect")
    expect(mqtt.publish).toHaveBeenLastCalledWith(
      "ps5-mqtt/test",
      expect.stringContaining('"power":"STANDBY"'),
      { qos: 1, retain: true },
    )
    expect(mqtt.listenerCount("connect")).toBe(1)
  } finally {
    task.cancel()
  }
})

test("an invalid power command cannot cancel polling", async () => {
  jest.useFakeTimers()
  const { channel, check, task } = start()
  try {
    channel.put({ type: "POLL_DEVICES" })
    channel.put({ type: "CHANGE_POWER_MODE", payload: { mode: "OFF" } })
    await jest.advanceTimersByTimeAsync(110)
    expect(check).toHaveBeenCalledTimes(3)
  } finally {
    task.cancel()
    jest.useRealTimers()
  }
})
