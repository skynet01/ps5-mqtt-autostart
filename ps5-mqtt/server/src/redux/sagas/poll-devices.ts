import { delay, getContext, put, race, select, take } from "redux-saga/effects"
import { CHECK_BOOST, Settings, SETTINGS } from "../../services"
import type { CheckBoost } from "../../smart-check"
import { createErrorLogger } from "../../util/error-logger"
import { checkDevicesState } from "../action-creators"
import { getDeviceList } from "../selectors"
import type { Device } from "../types"

const debugError = createErrorLogger()

function* pollDevices() {
  const { checkDevicesInterval, smartCheck }: Settings =
    yield getContext(SETTINGS)
  const boost: CheckBoost | undefined = smartCheck
    ? yield getContext(CHECK_BOOST)
    : undefined

  while (true) {
    let interval = checkDevicesInterval
    try {
      yield put(checkDevicesState())

      // Smart checks: the normal interval while a console is awake (so
      // standby is still noticed quickly), a boost is running, or no console
      // is known yet (discovery still running at start-up); otherwise the
      // slower idle interval.
      if (smartCheck && boost && !boost.active()) {
        const devices: Device[] = yield select(getDeviceList)
        if (
          devices.length > 0 &&
          !devices.some((d) => d.available && d.status === "AWAKE")
        ) {
          interval = smartCheck.idleInterval
        }
      }
    } catch (e) {
      debugError(e)
    }

    if (interval > checkDevicesInterval) {
      // A boost ends the idle wait early so the console is checked at once.
      yield race({
        wait: delay(interval),
        boost: take("BOOST_DEVICE_CHECKS"),
      })
    } else {
      yield delay(interval)
    }
  }
}

export { pollDevices }
