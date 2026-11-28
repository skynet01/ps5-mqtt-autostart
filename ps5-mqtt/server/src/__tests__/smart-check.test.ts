import { describe, expect, it } from "@jest/globals"
import { createCheckBoost, resolveSmartCheck } from "../smart-check"

describe("Smart check options", () => {
  it("is off unless enabled", () => {
    expect(resolveSmartCheck(undefined, 7000)).toBeUndefined()
    expect(resolveSmartCheck({ enabled: false }, 7000)).toBeUndefined()
  })

  it("fills defaults, keeps idle at least the normal interval, and cleans triggers", () => {
    expect(
      resolveSmartCheck(
        {
          enabled: true,
          idle_interval: 3000,
          triggers: [
            {
              entity_id: " media_player.reciever ",
              attribute: "source",
              value: "PS4",
            },
            { entity_id: "media_player.office_speakers", attribute: " " },
            { entity_id: "not an entity" },
          ],
        },
        7000,
      ),
    ).toEqual({
      idleInterval: 7000,
      boostDuration: 180000,
      triggers: [
        {
          entity_id: "media_player.reciever",
          attribute: "source",
          value: "PS4",
        },
        { entity_id: "media_player.office_speakers" },
      ],
    })
  })
})

describe("Check boost", () => {
  it("runs for its duration and extends on a new trigger", () => {
    let clock = 0
    const boost = createCheckBoost(1000, () => clock)
    expect(boost.active()).toBe(false)
    boost.trigger()
    clock = 600
    expect(boost.active()).toBe(true)
    boost.trigger()
    clock = 1500
    expect(boost.active()).toBe(true)
    clock = 1600
    expect(boost.active()).toBe(false)
  })
})
