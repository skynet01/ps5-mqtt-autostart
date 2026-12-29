import { configureStore } from "@reduxjs/toolkit"
import MQTT from "async-mqtt"
import createDebugger from "debug"
import os from "os"
import path from "path"
import createSagaMiddleware from "redux-saga"

import { AppConfig, getAppConfig } from "./config"
import { createPlayactorClient } from "./playactor/client"
import { PsnAccount } from "./psn-account"
import reducer, {
  boostDeviceChecks,
  getDeviceList,
  getDeviceRegistry,
  pollDevices,
  pollDiscovery,
  pollPsnPresence,
  registerDevice,
  registerPsnAccount,
  saga,
  setPowerMode,
  updateAccount,
} from "./redux"
import { Dispatch } from "./redux/types"
import { homeAssistantApi, watchHomeAssistantTriggers } from "./ha-triggers"
import {
  CHECK_BOOST,
  MQTT_CLIENT,
  POWER_OFF,
  PLAYACTOR_CLIENT,
  Settings,
  SETTINGS,
} from "./services"
import { createCheckBoost, resolveSmartCheck } from "./smart-check"
import { registerShutdownHandlers } from "./shutdown"
import {
  createMinionAutostart,
  createMinionLauncher,
  createReactorPowerOff,
  reactorSupportsTitlePrefix,
  resolveAutostartOptions,
  withReactorFeatures,
} from "./minion-autostart"
import { createErrorLogger } from "./util/error-logger"
import { loadHelper } from "./ps5-helper"
import { APP_COMMANDS, createPs5Apps } from "./ps5-apps"
import { setupWebserver } from "./web-server"

const debug = createDebugger("@ha:ps5")
// Under @ha:ps5:* so the add-on's default logger setting shows it.
const debugSmartCheck = createDebugger("@ha:ps5:smart-check")
const debugMqtt = createDebugger("@ha:ps5:mqtt")
const debugState = createDebugger("@ha:state")
const debugMinion = createDebugger("@ha:ps5:minion")
const logError = createErrorLogger()

const createMqtt = async (
  appConfig: AppConfig,
): Promise<MQTT.AsyncMqttClient> => {
  return await MQTT.connectAsync(`mqtt://${appConfig.mqtt.host}`, {
    password: appConfig.mqtt.pass,
    port: parseInt(appConfig.mqtt.port || "1883", 10),
    username: appConfig.mqtt.user,
    reconnectPeriod: 2000,
    connectTimeout: 3 * 60 * 1000, // 3 minutes
  })
}

// Bootstraps each configured PSN account and dispatches it via
// UPDATE_PSN_ACCOUNT, which both populates it into the store (the reducer
// keys accounts by accountId) and triggers the persist-psn-account saga to
// mirror it to disk — the same path a periodic presence-check refresh goes
// through. Requires the store/saga middleware to already be running.
// Returns how many accounts were bootstrapped successfully.
async function bootstrapPsnAccounts(
  accounts: AppConfig.PsnAccountInfo[],
  dispatch: Dispatch,
): Promise<number> {
  let successCount = 0
  for (const accountInfo of accounts) {
    try {
      const account = await PsnAccount.exchangeNpssoForPsnAccount(
        accountInfo.npsso,
        accountInfo.username,
        dispatch,
      )
      const trackedAccount = {
        ...account,
        preferredDevices: {
          ps4: accountInfo.preferred_ps4,
          ps5: accountInfo.preferred_ps5,
        },
      }
      dispatch(registerPsnAccount(trackedAccount))
      dispatch(updateAccount(trackedAccount))
      successCount += 1
    } catch (e) {
      logError(e)
      logError(
        `Account '${accountInfo.username ?? "unknown"}' retrieval failed. Activity for this account will not be tracked.`,
      )
    }
  }
  return successCount
}

export async function run() {
  // Register first so a stop request during startup (e.g. while still waiting
  // on the MQTT broker) also exits cleanly instead of dying from the signal.
  const connections: { mqtt?: MQTT.AsyncMqttClient } = {}
  registerShutdownHandlers({ cleanup: () => connections.mqtt?.end() })

  const appConfig = getAppConfig()
  createDebugger("@ha:ps5-sensitive:parsed-config")(appConfig)

  debug("Started")

  debug("Establishing MQTT Connection...")
  const mqtt: MQTT.AsyncMqttClient = await createMqtt(appConfig)
  connections.mqtt = mqtt
  debug("Connected to MQTT Broker!")

  const checkDevicesInterval = appConfig.device_check_interval || 5000
  const settings: Settings = {
    // polling intervals
    checkDevicesInterval,
    checkAccountInterval: appConfig.account_check_interval || 5000,
    checkAccountIdleInterval: appConfig.account_idle_check_interval || 60000,
    discoverDevicesInterval: appConfig.device_discovery_interval || 60000,

    credentialStoragePath:
      appConfig.credentialsStoragePath ??
      path.join(os.homedir(), ".config", "playactor", "credentials.json"),
    allowPs4Devices: appConfig.include_ps4_devices ?? true,

    loginPasscode: appConfig.login_passcode,

    deviceDiscoveryBroadcastAddress:
      appConfig.device_discovery_broadcast_address,

    discoveryTopic: appConfig.mqtt.discovery_topic,
    minionAutostart: Boolean(process.env.PS5_MQTT_REACTOR_PATH),

    smartCheck: resolveSmartCheck(appConfig.smart_check, checkDevicesInterval),
    turnOffFully:
      Boolean(process.env.PS5_MQTT_REACTOR_PATH) &&
      appConfig.power_off?.toLowerCase() === "turn off",
  }
  const checkBoost = createCheckBoost(settings.smartCheck?.boostDuration ?? 0)

  const reactorPath = process.env.PS5_MQTT_REACTOR_PATH
  const requestedAutostart = resolveAutostartOptions(appConfig.autostart)
  const titlePrefixSupported =
    !!reactorPath && reactorSupportsTitlePrefix(reactorPath)
  const autostartOptions = withReactorFeatures(
    requestedAutostart,
    titlePrefixSupported,
  )
  if (
    reactorPath &&
    requestedAutostart.enabled &&
    requestedAutostart.titlePrefix &&
    !titlePrefixSupported
  ) {
    logError(
      `Title match "Starts with" needs the arm64 build of Reactor; this machine uses exact matching, so set the title to the tile's full name ("${requestedAutostart.title}" must match it exactly)`,
    )
  }
  const autostart =
    reactorPath && autostartOptions.enabled
      ? createMinionAutostart(
          createMinionLauncher(
            reactorPath,
            settings.credentialStoragePath,
            settings.loginPasscode,
            autostartOptions,
          ),
          (error) =>
            logError(
              `Autostart on wake failed: ${error instanceof Error ? error.message : String(error)}`,
            ),
          Date.now,
          true,
        )
      : undefined
  // Shown with the default log filter, so a quiet log says why.
  if (!reactorPath)
    debugMinion(
      "Autostart on wake is off: Reactor isn't installed in this add-on",
    )
  else if (!autostartOptions.enabled)
    debugMinion(
      "Autostart on wake is off: turn on Open an app on wake in the add-on's Configuration",
    )
  else
    debugMinion(
      'Autostart on wake is on: opening "%s" on the %s tab',
      autostartOptions.title,
      autostartOptions.tab === "media" ? "Media" : "Games",
    )

  const playactorClient = createPlayactorClient({
    credentialStoragePath: settings.credentialStoragePath,
    loginPasscode: settings.loginPasscode,
    allowPs4Devices: settings.allowPs4Devices,
  })

  try {
    const sagaMiddleware = createSagaMiddleware({
      context: {
        [MQTT_CLIENT]: mqtt,
        [SETTINGS]: settings,
        [PLAYACTOR_CLIENT]: playactorClient,
        [CHECK_BOOST]: checkBoost,
        [POWER_OFF]: reactorPath
          ? createReactorPowerOff(
              reactorPath,
              settings.credentialStoragePath,
              settings.loginPasscode,
            )
          : undefined,
      },
    })
    const store = configureStore({
      reducer,
      middleware: (getDefaultMiddleware) =>
        getDefaultMiddleware().concat(sagaMiddleware),
      preloadedState: {
        devices: {},
        accounts: {},
      },
    })
    // Running app, Close game and Open app (jailbroken PS5s, see ./ps5-helper.ts).
    const helperElf = process.env.PS5_MQTT_HELPER_ELF
    const helper = appConfig.apps_helper ? loadHelper(helperElf) : undefined
    if (appConfig.apps_helper && !helper)
      logError(
        `Running app, Close game and Open app are on, but the PS5 helper isn't in this add-on (${helperElf ?? "no PS5_MQTT_HELPER_ELF"})`,
      )
    const ps5Apps = createPs5Apps({
      mqtt,
      discoveryTopic: settings.discoveryTopic,
      helper,
      logError: (message) => logError(message),
    })
    store.subscribe(() => {
      debugState(JSON.stringify(store.getState(), null, 2))
      autostart?.observe(getDeviceList(store.getState()))
      ps5Apps.observe(getDeviceList(store.getState()))
    })
    sagaMiddleware.run(saga)

    // Bootstrapping accounts dispatches through the store (persist-psn-account
    // saga included), so it can only happen once the store/saga middleware
    // above are running.
    const accountCount = await bootstrapPsnAccounts(
      appConfig.psn_accounts ?? [],
      store.dispatch,
    )
    createDebugger("@ha:ps5-sensitive:registered-accounts")(
      store.getState().accounts,
    )

    // Seed any statically-configured devices so they're controllable without
    // waiting on (or requiring) UDP-broadcast discovery. Real discovery still
    // runs and will register anything else it finds.
    for (const device of appConfig.static_devices ?? []) {
      store.dispatch(
        registerDevice({
          ...device,
          available: device.available ?? true,
          activity: undefined,
          normalizedName:
            device.normalizedName ??
            device.name
              .replace(/[^a-zA-Z\d\s-_:]/g, "")
              .replace(/[\s-]/g, "_")
              .toLowerCase(),
        }),
      )
    }

    const cmdTopicRegEx = /^ps5-mqtt\/([^/]*)\/set\/(.*)$/

    // Smart checks: check right away, then at the normal interval for a
    // while, when something suggests a console is about to be used.
    const boostChecks = (reason: string) => {
      if (!settings.smartCheck) return
      debugSmartCheck("Boost: %s", reason)
      checkBoost.trigger()
      store.dispatch(boostDeviceChecks())
    }
    if (settings.smartCheck) {
      debugSmartCheck(
        "On: idle interval %d ms, boost %d ms",
        settings.smartCheck.idleInterval,
        settings.smartCheck.boostDuration,
      )
      const api = homeAssistantApi(process.env)
      if (settings.smartCheck.triggers.length && api) {
        watchHomeAssistantTriggers({
          ...api,
          triggers: settings.smartCheck.triggers,
          onTrigger: (entityId) => boostChecks(entityId),
        })
      } else if (settings.smartCheck.triggers.length) {
        logError(
          "Status-check triggers need the Home Assistant API: run as an add-on, or set HOME_ASSISTANT_URL and HOME_ASSISTANT_TOKEN (or publish to ps5-mqtt/check_now instead)",
        )
      }
    }

    mqtt.on("message", async (topic, payload, packet) => {
      debugMqtt("MQTT Message received", topic)

      if (topic === "ps5-mqtt/check_now") {
        boostChecks("MQTT check_now")
        return
      }

      if (cmdTopicRegEx.test(topic)) {
        const matches = cmdTopicRegEx.exec(topic)
        if (!matches) {
          return
        }
        const [, deviceId, deviceProperty] = matches
        const data = payload.toString()
        // The retired autostart switch; its retained topic is being cleared.
        if (deviceProperty === "minion_autostart") return
        const devices = getDeviceRegistry(store.getState())
        const device = devices[deviceId]
        if (
          device !== undefined &&
          APP_COMMANDS.includes(deviceProperty) &&
          // A retained command would run again every time the add-on starts.
          !packet?.retain
        ) {
          await ps5Apps.handle(device, deviceProperty, data)
          return
        }
        if (
          device?.type === "PS5" &&
          deviceProperty === "rest_mode" &&
          !packet?.retain
        ) {
          store.dispatch(setPowerMode(device, "STANDBY", true))
          return
        }
        if (device !== undefined && deviceProperty === "power") {
          // Any power command stops the polling, and only a wake or a standby
          // starts it again.
          if (data !== "AWAKE" && data !== "STANDBY") {
            debugMqtt(`Ignored ${topic}: send AWAKE or STANDBY`)
            return
          }
          if (data === "AWAKE") boostChecks(`wake command for ${device.name}`)
          store.dispatch(setPowerMode(device, data))
        }
      }
    })

    await mqtt.subscribe("ps5-mqtt/#")

    // don't poll if there are no accounts registered
    if (accountCount > 0) {
      store.dispatch(pollPsnPresence())
    }

    store.dispatch(pollDiscovery())
    store.dispatch(pollDevices())
  } catch (e) {
    logError(e)
  }

  setupWebserver(appConfig.frontendPort ?? 3000, settings)
}
