import type MQTT from "async-mqtt"
import { createErrorLogger } from "./error-logger"

const logError = createErrorLogger()
type Client = MQTT.AsyncClient
type Pending = { value: string; sending: boolean }
const publishers = new WeakMap<Client, ReturnType<typeof createPublisher>>()

// Keep at most one outstanding publish and one latest value per retained topic.
// A broker outage must not stop the device sagas or queue every poll result.
function createPublisher(mqtt: Client) {
  const pending = new Map<string, Pending>()
  let retry: NodeJS.Timeout | undefined

  async function send(topic: string, entry: Pending) {
    if (entry.sending || mqtt.connected === false) return
    entry.sending = true
    try {
      for (;;) {
        const value = entry.value
        await mqtt.publish(topic, value, { qos: 1, retain: true })
        if (entry.value === value) {
          pending.delete(topic)
          return
        }
      }
    } catch (error) {
      logError("MQTT publish failed for %s", topic, error)
      retry ??= setTimeout(flush, 15000).unref()
    } finally {
      entry.sending = false
    }
  }

  function flush() {
    clearTimeout(retry)
    retry = undefined
    for (const [topic, entry] of pending) void send(topic, entry)
  }
  mqtt.on("connect", flush)
  return (topic: string, value: string) => {
    const entry = pending.get(topic) ?? { value, sending: false }
    entry.value = value
    pending.set(topic, entry)
    void send(topic, entry)
  }
}

export function publishRetained(mqtt: Client, topic: string, value: string) {
  let publish = publishers.get(mqtt)
  if (!publish) {
    publish = createPublisher(mqtt)
    publishers.set(mqtt, publish)
  }
  publish(topic, value)
}
