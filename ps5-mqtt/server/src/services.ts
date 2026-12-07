import type { SmartCheckOptions } from "./smart-check"

export const MQTT_CLIENT = "MQTT"
export const SETTINGS = "SETTINGS"
export const PLAYACTOR_CLIENT = "PLAYACTOR_CLIENT"
export const CHECK_BOOST = "CHECK_BOOST"
// (device) => Promise<void>: turns a console fully off (Reactor), if set.
export const POWER_OFF = "POWER_OFF"

export interface Settings {
  // polling intervals
  checkDevicesInterval: number
  discoverDevicesInterval: number
  checkAccountInterval: number
  // used instead of checkAccountInterval while no console is awake
  checkAccountIdleInterval: number

  credentialStoragePath: string
  allowPs4Devices: boolean

  // Optional PS5 login passcode, forwarded to playactor as `--pass-code` so
  // standby/wake still work when the console profile is passcode-protected
  // (otherwise playactor fails with PASSCODE_IS_NEEDED).
  loginPasscode?: string

  deviceDiscoveryBroadcastAddress?: string

  discoveryTopic: string
  minionAutostart?: boolean

  // Smart device checks (see ../smart-check.ts); undefined when off.
  smartCheck?: SmartCheckOptions

  // Turning the switch off shuts the console down instead of rest mode.
  turnOffFully?: boolean
}
