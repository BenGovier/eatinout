const numberFormatter = new Intl.NumberFormat("en-GB")
const percentFormatter = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 })
const shortDateFormatter = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })
const longDateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
})
const instantFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
})

export function formatNumber(value: number) {
  return numberFormatter.format(value)
}

export function formatPercent(value: number) {
  return `${percentFormatter.format(value)}%`
}

function dateKeyToUtc(dateKey: string) {
  return new Date(`${dateKey}T00:00:00Z`)
}

/** Formats a London calendar day key (YYYY-MM-DD). */
export function formatDay(dateKey: string) {
  return shortDateFormatter.format(dateKeyToUtc(dateKey))
}

export function formatDayLong(dateKey: string) {
  return longDateFormatter.format(dateKeyToUtc(dateKey))
}

/** Formats a timestamp as a London calendar date. */
export function formatInstant(value: string | null) {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "—" : instantFormatter.format(date)
}

export function formatRange(startDate: string, endDate: string) {
  return startDate === endDate ? formatDayLong(startDate) : `${formatDay(startDate)} – ${formatDayLong(endDate)}`
}
