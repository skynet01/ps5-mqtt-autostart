import * as fs from "fs"
import * as process from "process"
import lodash from "lodash"
import createDebugger from "debug"

import type { RawAutostartOptions } from "./minion-autostart"
import type { RawSmartCheckOptions } from "./smart-check"
import type { Device } from "./redux/types"
import { createErrorLogger } from "./util/error-logger"

const logError = createErrorLogger()
const logSensitive = createDebugger("@ha:ps5-sensitive:raw-config")

export interface AppConfig {
  // yml options
  mqtt: AppConfig.MqttConfig

  device_check_interval: number
  device_discovery_interval: number

  include_ps4_devices: boolean
  device_discovery_broadcast_address: string

  // Optional PS5 profile login passcode (numeric passcode or a space-separated
  // string of key names) forwarded to playactor for standby/wake.
  login_passcode?: string

  psn_accounts: AppConfig.PsnAccountInfo[]

  account_check_interval: number
  account_idle_check_interval?: number

  static_devices?: Device[]

  // App to open on wake (local autostart build).
  autostart?: RawAutostartOptions

  // Slower device checks while no console is awake (see ./smart-check.ts).
  smart_check?: RawSmartCheckOptions

  // What turning the switch off does: "Rest mode" (default) or "Turn off".
  power_off?: string

  // Running app, Close game and Open app through the PS5 helper payload
  // (jailbroken consoles with an ELF loader on port 9021).
  apps_helper?: boolean

  // non yml options
  credentialsStoragePath: string
  frontendPort: string
}

export namespace AppConfig {
  export interface PsnAccountInfo {
    npsso: string
    username?: string
    preferred_ps5?: string
    preferred_ps4?: string
  }

  export interface MqttConfig {
    host: string
    pass: string
    port: string
    user: string
    discovery_topic: string
  }

  export interface MqttConfig {
    host: string
    pass: string
    port: string
    user: string
    discovery_topic: string
  }
}

export function getAppConfig(): AppConfig {
  const { CONFIG_PATH } = process.env

  const configFileOptions = getJsonConfig(CONFIG_PATH)
  const envOptions = getEnvConfig()

  return lodash.merge(configFileOptions, envOptions) as AppConfig
}

// The add-on groups some options in the UI ("ps5", "advanced"). Inside the
// app they stay top-level keys, as upstream and the Docker env config use.
// A grouped value wins over an old top-level one.
export function flattenOptionGroups(
  options: Record<string, unknown>,
): Partial<AppConfig> {
  const { ps5, advanced, ...rest } = options as {
    ps5?: Record<string, unknown>
    advanced?: Record<string, unknown>
  } & Record<string, unknown>
  const defined = (group?: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(group ?? {}).filter(
        ([, v]) => v !== undefined && v !== null,
      ),
    )
  return {
    ...rest,
    ...defined(ps5),
    ...defined(advanced),
  } as Partial<AppConfig>
}

function getJsonConfig(configPath: string | undefined): Partial<AppConfig> {
  if (configPath === undefined || !fs.existsSync(configPath)) {
    logError(`config could not be read from '${configPath}'`)
    return {}
  }
  const optionsRaw = fs.readFileSync(configPath, { encoding: "utf-8" })
  logSensitive(optionsRaw)
  return flattenOptionGroups(
    parseOptions<Record<string, unknown>>(optionsRaw, `'${configPath}'`) ?? {},
  )
}

function parseOptions<T>(text: string, source: string): T | undefined {
  try {
    return JSON.parse(text)
  } catch (err) {
    // These options hold the MQTT password and NPSSO tokens, and JSON.parse
    // quotes the text around a mistake in its message, so log only where it is.
    const [place] = /line \d+ column \d+/.exec((err as Error).message) ?? []
    logError(
      `Received invalid options: ${source} is not valid JSON, so it is ignored.` +
        (place ? ` The mistake is at ${place}.` : ""),
    )
    return undefined
  }
}

function getEnvConfig(): Partial<AppConfig> {
  const {
    MQTT_HOST,
    MQTT_PASSWORD,
    MQTT_PORT,
    MQTT_USERNAME,
    DISCOVERY_TOPIC,

    FRONTEND_PORT,

    CREDENTIAL_STORAGE_PATH,

    LOGIN_PASSCODE,

    INCLUDE_PS4_DEVICES,

    APPS_HELPER,

    DEVICE_DISCOVERY_BROADCAST_ADDRESS,

    DEVICE_CHECK_INTERVAL,
    DEVICE_DISCOVERY_INTERVAL,
    ACCOUNT_CHECK_INTERVAL,
    ACCOUNT_IDLE_CHECK_INTERVAL,

    PSN_ACCOUNTS,

    STATIC_DEVICES,
  } = process.env

  return {
    mqtt: {
      host: MQTT_HOST,
      port: MQTT_PORT,
      pass: MQTT_PASSWORD,
      user: MQTT_USERNAME,
      discovery_topic: DISCOVERY_TOPIC || "homeassistant",
    },

    device_check_interval: DEVICE_CHECK_INTERVAL
      ? parseInt(DEVICE_CHECK_INTERVAL, 10)
      : undefined,
    device_discovery_interval: DEVICE_DISCOVERY_INTERVAL
      ? parseInt(DEVICE_DISCOVERY_INTERVAL, 10)
      : undefined,
    account_check_interval: ACCOUNT_CHECK_INTERVAL
      ? parseInt(ACCOUNT_CHECK_INTERVAL, 10)
      : undefined,
    account_idle_check_interval: ACCOUNT_IDLE_CHECK_INTERVAL
      ? parseInt(ACCOUNT_IDLE_CHECK_INTERVAL, 10)
      : undefined,

    psn_accounts: PSN_ACCOUNTS
      ? parseOptions<AppConfig.PsnAccountInfo[]>(PSN_ACCOUNTS, "PSN_ACCOUNTS")
      : undefined,
    include_ps4_devices: Boolean(INCLUDE_PS4_DEVICES)
      ? JSON.parse(INCLUDE_PS4_DEVICES)
      : undefined,

    apps_helper: APPS_HELPER ? JSON.parse(APPS_HELPER) : undefined,

    device_discovery_broadcast_address: DEVICE_DISCOVERY_BROADCAST_ADDRESS,

    login_passcode: LOGIN_PASSCODE,

    credentialsStoragePath: CREDENTIAL_STORAGE_PATH,
    frontendPort: FRONTEND_PORT,

    static_devices: STATIC_DEVICES ? JSON.parse(STATIC_DEVICES) : undefined,
  } as Partial<
    AppConfig & {
      mqtt: Partial<AppConfig.MqttConfig>
    }
  >
}
