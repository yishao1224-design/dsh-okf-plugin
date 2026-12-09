/**
 * OKF v0.3 timestamps (SPEC §5): an RFC 3339 date-time with an offset, or a
 * date alone, which means the start of that day in UTC. Anything else does
 * not parse, and a `stale_after` that does not parse is never fresh (§5.5).
 *
 * @module
 */

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/

/**
 * Read an OKF timestamp.
 * @param value - the raw value (quotes already dropped), or a YAML-native date.
 * @returns milliseconds since the epoch, or undefined when it is absent or malformed.
 */
export function parseInstant(value: unknown): number | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.getTime()
  if (typeof value !== 'string') return undefined
  const raw = value.trim()
  if (raw === '') return undefined
  if (DATE.test(raw)) {
    const ms = Date.parse(`${raw}T00:00:00Z`)
    return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== raw ? undefined : ms
  }
  if (!DATE_TIME.test(raw)) return undefined
  const ms = Date.parse(raw.replace(' ', 'T'))
  return Number.isNaN(ms) ? undefined : ms
}

/**
 * Freshness of a page by its `stale_after` (SPEC §5.5).
 * @param staleAfter - the raw value, if any.
 * @param now - the current instant, in ms.
 * @returns `fresh` when absent or in the future, `stale` when `now >= stale_after`, `malformed` when it does not parse.
 */
export function freshness(staleAfter: string | undefined, now: number): 'fresh' | 'stale' | 'malformed' {
  if (staleAfter === undefined || staleAfter.trim() === '') return 'fresh'
  const at = parseInstant(staleAfter)
  if (at === undefined) return 'malformed'
  return now >= at ? 'stale' : 'fresh'
}

/**
 * Now as an RFC 3339 date-time in UTC, to the second (`2026-12-09T05:21:46Z`):
 * the form OKF asks for in `generated.at` and `verified[].at`.
 * @param date - the instant; default now.
 * @returns the text.
 */
export function instantText(date: Date = new Date()): string {
  return date.toISOString().replace(/\.\d+Z$/, 'Z')
}
