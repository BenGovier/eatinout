export const REPORTING_TIME_ZONE = "Europe/London"
export const PRESET_RANGES = ["7", "30", "90"] as const
export const MAX_CUSTOM_DAYS = 366
export const DEFAULT_RANGE = "30"

export type RangePreset = (typeof PRESET_RANGES)[number] | "custom"

export type TimeWindow = { start: Date; end: Date }

export type ReportingPeriod = {
  range: RangePreset
  days: number
  /** First London calendar day of the current period (YYYY-MM-DD). */
  startDate: string
  /** Last London calendar day of the current period, inclusive (YYYY-MM-DD). */
  endDate: string
  previousStartDate: string
  previousEndDate: string
  /** Half-open [start, end) instants for the current period. */
  current: TimeWindow
  /** The same number of calendar days immediately before the current period. */
  previous: TimeWindow
  /** True when the current period ends today, so its last day is still in progress. */
  includesToday: boolean
}

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

const dateKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: REPORTING_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

const wallClockFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: REPORTING_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
})

function partsOf(formatter: Intl.DateTimeFormat, instant: Date) {
  const values: Record<string, number> = {}
  for (const part of formatter.formatToParts(instant)) {
    if (part.type !== "literal") values[part.type] = Number(part.value)
  }
  return values
}

/** The London calendar day (YYYY-MM-DD) that contains the instant. */
export function londonDateKey(instant: Date): string {
  const { year, month, day } = partsOf(dateKeyFormatter, instant)
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

function londonOffsetMs(instant: Date): number {
  const p = partsOf(wallClockFormatter, instant)
  const wallClockAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return wallClockAsUtc - Math.floor(instant.getTime() / 1000) * 1000
}

export function isValidDateKey(value: string): boolean {
  if (!DATE_KEY_PATTERN.test(value)) return false
  const [year, month, day] = value.split("-").map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** The instant London midnight begins on the given calendar day (handles GMT and BST). */
export function londonMidnight(dateKey: string): Date {
  const [year, month, day] = dateKey.split("-").map(Number)
  const utcMidnight = Date.UTC(year, month - 1, day)
  // London clocks change at 01:00 UTC, so midnight local time always exists and is unambiguous
  const firstGuess = utcMidnight - londonOffsetMs(new Date(utcMidnight))
  return new Date(utcMidnight - londonOffsetMs(new Date(firstGuess)))
}

export function addDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

export function daysBetweenInclusive(startKey: string, endKey: string): number {
  const toUtc = (key: string) => {
    const [year, month, day] = key.split("-").map(Number)
    return Date.UTC(year, month - 1, day)
  }
  return Math.round((toUtc(endKey) - toUtc(startKey)) / 86_400_000) + 1
}

/** Every London calendar day from startKey for the given number of days. */
export function dayKeys(startKey: string, days: number): string[] {
  return Array.from({ length: days }, (_, index) => addDays(startKey, index))
}

/** N London calendar days ending today (inclusive), e.g. the 30-day window used for "no recent claims". */
export function trailingDaysWindow(days: number, now: Date): TimeWindow {
  const today = londonDateKey(now)
  return { start: londonMidnight(addDays(today, -(days - 1))), end: londonMidnight(addDays(today, 1)) }
}

export function isWithin(value: string | null | undefined, window: TimeWindow): boolean {
  if (!value) return false
  const time = new Date(value).getTime()
  return Number.isFinite(time) && time >= window.start.getTime() && time < window.end.getTime()
}

function buildPeriod(range: RangePreset, startDate: string, endDate: string, today: string): ReportingPeriod {
  const days = daysBetweenInclusive(startDate, endDate)
  const previousStartDate = addDays(startDate, -days)
  const previousEndDate = addDays(startDate, -1)
  return {
    range,
    days,
    startDate,
    endDate,
    previousStartDate,
    previousEndDate,
    current: { start: londonMidnight(startDate), end: londonMidnight(addDays(endDate, 1)) },
    previous: { start: londonMidnight(previousStartDate), end: londonMidnight(startDate) },
    includesToday: endDate === today,
  }
}

export type PeriodResult = { period: ReportingPeriod; error?: undefined } | { period?: undefined; error: string }

/**
 * Accepts `range=7|30|90` (London calendar days ending today, inclusive) or
 * `range=custom&from=YYYY-MM-DD&to=YYYY-MM-DD` (inclusive London dates).
 */
export function resolvePeriod(params: URLSearchParams, now: Date = new Date()): PeriodResult {
  const today = londonDateKey(now)
  const range = (params.get("range")?.trim() || DEFAULT_RANGE) as RangePreset

  if ((PRESET_RANGES as readonly string[]).includes(range)) {
    const days = Number(range)
    return { period: buildPeriod(range, addDays(today, -(days - 1)), today, today) }
  }

  if (range !== "custom") return { error: "Range must be 7, 30, 90 or custom" }

  const from = params.get("from")?.trim() ?? ""
  const to = params.get("to")?.trim() ?? ""
  if (!isValidDateKey(from) || !isValidDateKey(to)) return { error: "Custom ranges need from and to dates as YYYY-MM-DD" }
  if (from > to) return { error: "The start date must be on or before the end date" }
  if (to > today) return { error: "The end date cannot be in the future" }
  if (daysBetweenInclusive(from, to) > MAX_CUSTOM_DAYS) return { error: `Custom ranges cannot exceed ${MAX_CUSTOM_DAYS} days` }

  return { period: buildPeriod("custom", from, to, today) }
}
