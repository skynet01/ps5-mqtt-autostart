// Smart device checks: while no console is awake, check on a slow idle
// interval instead of the normal one, and switch back to the normal interval
// for a while when something suggests a console is about to be used (a Home
// Assistant trigger such as a receiver switching to the console's input, a
// wake command, or an MQTT "check now"). Off unless enabled in the options.

export interface SmartCheckTrigger {
  entity_id: string
  attribute?: string
  value?: string
}

export interface RawSmartCheckOptions {
  enabled?: boolean
  idle_interval?: number
  boost_duration?: number
  triggers?: SmartCheckTrigger[]
}

export interface SmartCheckOptions {
  idleInterval: number
  boostDuration: number
  triggers: SmartCheckTrigger[]
}

export const DEFAULT_IDLE_INTERVAL = 60_000
export const DEFAULT_BOOST_DURATION = 180_000

// undefined when smart checks are off. The idle interval is never shorter
// than the normal one.
export function resolveSmartCheck(
  raw: RawSmartCheckOptions | undefined,
  checkInterval: number,
): SmartCheckOptions | undefined {
  if (!raw?.enabled) return undefined
  const positive = (value: number | undefined, fallback: number) =>
    Number.isFinite(value) && (value as number) > 0
      ? (value as number)
      : fallback
  return {
    idleInterval: Math.max(
      positive(raw.idle_interval, DEFAULT_IDLE_INTERVAL),
      checkInterval,
    ),
    boostDuration: positive(raw.boost_duration, DEFAULT_BOOST_DURATION),
    triggers: (raw.triggers ?? [])
      .map((t) => ({
        entity_id: t.entity_id?.trim(),
        ...(t.attribute?.trim() ? { attribute: t.attribute.trim() } : {}),
        ...(t.value !== undefined && String(t.value).trim() !== ""
          ? { value: String(t.value).trim() }
          : {}),
      }))
      .filter((t) => /^[a-z_]+\.[a-z0-9_]+$/.test(t.entity_id ?? "")),
  }
}

export interface CheckBoost {
  // Start (or extend) a boost.
  trigger(): void
  active(): boolean
}

export function createCheckBoost(
  durationMs: number,
  now: () => number = Date.now,
): CheckBoost {
  let until = 0
  return {
    trigger() {
      until = Math.max(until, now() + durationMs)
    },
    active() {
      return now() < until
    },
  }
}
