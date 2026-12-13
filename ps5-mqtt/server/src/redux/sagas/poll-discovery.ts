import { delay, getContext, put } from "redux-saga/effects"
import { Settings, SETTINGS } from "../../services"
import { createErrorLogger } from "../../util/error-logger"
import { discoverDevices } from "../action-creators"

const debugError = createErrorLogger()

function* pollDisovery() {
  const { discoverDevicesInterval }: Settings = yield getContext(SETTINGS)

  while (true) {
    try {
      yield put(discoverDevices())
      // Allow even a shared five-second UI scan to complete before takeLatest.
      yield delay(Math.max(5500, discoverDevicesInterval))
    } catch (e) {
      debugError(e)
    }
  }
}

export { pollDisovery }
