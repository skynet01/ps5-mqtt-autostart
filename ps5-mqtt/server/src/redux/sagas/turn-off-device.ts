import lodash from "lodash"
import { call, getContext, put } from "redux-saga/effects"
import type { PlayactorClient } from "../../playactor/client"
import {
  PLAYACTOR_CLIENT,
  POWER_OFF,
  SETTINGS,
  type Settings,
} from "../../services"
import { createErrorLogger } from "../../util/error-logger"
import { setTransitioning, updateHomeAssistant } from "../action-creators"
import type { ChangePowerModeAction, Device } from "../types"

const debugError = createErrorLogger()

function* turnOffDevice(action: ChangePowerModeAction) {
  if (action.payload.mode !== "STANDBY") {
    return
  }

  const playactor: PlayactorClient = yield getContext(PLAYACTOR_CLIENT)
  const settings: Settings | undefined = yield getContext(SETTINGS)
  const powerOff: ((device: Device) => Promise<void>) | undefined =
    settings?.turnOffFully && !action.payload.restMode
      ? yield getContext(POWER_OFF)
      : undefined

  yield put(
    setTransitioning(
      lodash.merge({}, action.payload.device, { transitioning: true }),
    ),
  )
  try {
    if (powerOff) {
      yield call(powerOff, action.payload.device)
    } else {
      yield call(
        [playactor, playactor.standby],
        action.payload.device.address.address,
      )
    }

    // `device` is as it was when the command arrived, possibly mid-transition.
    // The 15 s timer may already have run, so writing `true` back would leave
    // nothing to clear it and no further status would be published.
    yield put(
      updateHomeAssistant({
        ...action.payload.device,
        status: "STANDBY",
        activity: undefined, // also clear the activity when a device turns off
        extras: {}, // and the running app the last check reported
        transitioning: false,
      }),
    )
  } catch (e) {
    debugError(e)
  }
}

export { turnOffDevice }
