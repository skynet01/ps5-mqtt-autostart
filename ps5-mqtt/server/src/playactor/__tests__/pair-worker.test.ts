import { EventEmitter } from "node:events"
import { Worker } from "node:worker_threads"
import type { IDiscoveredDevice } from "playactor/dist/discovery/model"
import { createPairingQueue } from "../pairing"

jest.mock("node:worker_threads", () => ({ Worker: jest.fn() }))

test("terminates every timed-out worker before reusing the registration port", async () => {
  jest.useFakeTimers()
  const terminate = jest.fn().mockResolvedValue(1)
  jest
    .mocked(Worker)
    .mockImplementation(
      () =>
        Object.assign(new EventEmitter(), { terminate }) as unknown as Worker,
    )
  try {
    const pair = createPairingQueue("unused")
    for (let i = 1; i <= 12; i++) {
      const failed = expect(
        pair({
          device: { status: "AWAKE" } as IDiscoveredDevice,
          pin: "01234567",
          accountId: "AQIDBAUGBwg=",
        }),
      ).rejects.toThrow("pairing failed")
      await jest.advanceTimersByTimeAsync(90001)
      await failed
      expect(terminate).toHaveBeenCalledTimes(i)
      expect(jest.getTimerCount()).toBe(0)
    }
  } finally {
    jest.useRealTimers()
  }
})
