import { testSaga } from "redux-saga-test-plan"
import { delay, getContext, put, race, select, take } from "redux-saga/effects"

import { CHECK_BOOST, Settings, SETTINGS } from "../../../services"
import type { CheckBoost } from "../../../smart-check"
import { checkDevicesState } from "../../action-creators"
import { getDeviceList } from "../../selectors"
import type { Device } from "../../types"
import { pollDevices } from "../poll-devices"

const device = (status: Device["status"], available = true) =>
  ({ status, available }) as Device

const boost = (active: boolean): CheckBoost => ({
  trigger: () => {},
  active: () => active,
})

const smart = {
  checkDevicesInterval: 7000,
  smartCheck: { idleInterval: 60000, boostDuration: 180000, triggers: [] },
} as unknown as Settings

describe("Poll devices saga", () => {
  test("checks on the normal interval when smart checks are off", () => {
    testSaga(pollDevices)
      .next()
      .is(getContext(SETTINGS))
      .next({ checkDevicesInterval: 7000 } as Settings)
      .is(put(checkDevicesState()))
      .next()
      .is(delay(7000))
      .next()
      .is(put(checkDevicesState()))
  })

  test("waits the idle interval, or a boost, while no console is awake", () => {
    testSaga(pollDevices)
      .next()
      .next(smart)
      .is(getContext(CHECK_BOOST))
      .next(boost(false))
      .is(put(checkDevicesState()))
      .next()
      .is(select(getDeviceList))
      .next([device("STANDBY"), device("AWAKE", false)])
      .is(race({ wait: delay(60000), boost: take("BOOST_DEVICE_CHECKS") }))
      .next({ boost: { type: "BOOST_DEVICE_CHECKS" } })
      .is(put(checkDevicesState()))
  })

  test("keeps the normal interval before any console is known", () => {
    testSaga(pollDevices)
      .next()
      .next(smart)
      .next(boost(false))
      .next()
      .next([])
      .is(delay(7000))
  })

  test("keeps the normal interval while a console is awake", () => {
    testSaga(pollDevices)
      .next()
      .next(smart)
      .next(boost(false))
      .next()
      .next([device("STANDBY"), device("AWAKE")])
      .is(delay(7000))
  })

  test("keeps the normal interval during a boost", () => {
    testSaga(pollDevices)
      .next()
      .next(smart)
      .next(boost(true))
      .is(put(checkDevicesState()))
      .next()
      .is(delay(7000))
  })
})
