import { publishRetained } from "../../util/publish-retained"
import type MQTT from "async-mqtt"
import { call, getContext, put } from "redux-saga/effects"

import { MQTT_CLIENT, SETTINGS, Settings } from "../../services"
import { HaMqtt } from "../../util/ha-mqtt"
import { addDevice, updateHomeAssistant } from "../action-creators"
import type { RegisterDeviceAction } from "../types"

function* registerDevice({ payload: device }: RegisterDeviceAction) {
  const mqtt: MQTT.AsyncClient = yield getContext(MQTT_CLIENT)
  const { discoveryTopic, minionAutostart, turnOffFully }: Settings =
    yield getContext(SETTINGS)

  const deviceConfig = HaMqtt.getMqttDeviceConfig(device)

  yield call(
    publishRetained,
    mqtt,
    `${discoveryTopic}/switch/${device.id}/power/config`,
    // https://www.home-assistant.io/integrations/switch.mqtt/
    JSON.stringify(<HaMqtt.Config.MqttSwitchEntity>{
      availability: [
        {
          topic: `ps5-mqtt/${device.id}`,
          value_template: "{{ value_json.device_status }}",
        },
      ],
      name: "power",
      command_topic: `ps5-mqtt/${device.id}/set/power`,
      state_topic: `ps5-mqtt/${device.id}`,
      unique_id: `${device.id}_power_ps5mqtt`,
      state_on: "AWAKE",
      state_off: "STANDBY",
      payload_on: "AWAKE",
      payload_off: "STANDBY",
      optimistic: false,
      value_template: "{{ value_json.power }}",
      icon: "mdi:sony-playstation",
      device: deviceConfig,
    }),
  )

  yield call(
    publishRetained,
    mqtt,
    `${discoveryTopic}/sensor/${device.id}/activity/config`,
    JSON.stringify(<HaMqtt.Config.MqttSensorEntity>{
      availability: [
        {
          topic: `ps5-mqtt/${device.id}`,
          value_template: "{{ value_json.device_status }}",
        },
      ],
      unique_id: `${device.id}_activity_ps5mqtt`,
      state_topic: `ps5-mqtt/${device.id}`,
      name: "activity",
      device: deviceConfig,
      enabled_by_default: true,
      json_attributes_topic: `ps5-mqtt/${device.id}`,
      value_template: "{{ value_json.activity }}",
    }),
  )

  // With power_off "Turn off" the switch shuts the console down, so a button
  // keeps rest mode at hand. Removed again when the option is "Rest mode".
  yield call(
    publishRetained,
    mqtt,
    `${discoveryTopic}/button/${device.id}/rest_mode/config`,
    turnOffFully && device.type === "PS5"
      ? JSON.stringify({
          availability: [
            {
              topic: `ps5-mqtt/${device.id}`,
              value_template: "{{ value_json.device_status }}",
            },
          ],
          name: "rest mode",
          unique_id: `${device.id}_rest_mode_ps5mqtt`,
          command_topic: `ps5-mqtt/${device.id}/set/rest_mode`,
          payload_press: "PRESS",
          icon: "mdi:power-sleep",
          device: deviceConfig,
        })
      : "",
  )

  // Autostart is configured in the add-on options now. Remove the old
  // per-console switch (and its retained command) from Home Assistant.
  if (minionAutostart && device.type === "PS5") {
    for (const topic of [
      `${discoveryTopic}/switch/${device.id}/minion_autostart/config`,
      `ps5-mqtt/${device.id}/set/minion_autostart`,
    ]) {
      yield call(publishRetained, mqtt, topic, "")
    }
  }

  yield put(addDevice(device))

  yield put(updateHomeAssistant(device))
}

export { registerDevice }
