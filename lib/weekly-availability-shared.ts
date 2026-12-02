// Client-safe types and wording for weekly voucher availability.
// The server attaches `weeklyAvailability` only to weekly limited offers, so
// its presence means legacy redemption counters must never be shown for that offer.

export type WeeklyAvailability =
  | { state: "available"; remaining: number; total: number }
  | { state: "sold_out"; replenishesMonday: boolean }
  | { state: "paused" }
  | { state: "unknown" }

export type WeeklyAvailabilityTone = "highlight" | "muted"

export interface WeeklyAvailabilityLabel {
  text: string
  tone: WeeklyAvailabilityTone
}

const LOW_STOCK_RATIO = 0.2

export function isWeeklyAvailability(value: unknown): value is WeeklyAvailability {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { state?: unknown }).state === "string"
  )
}

/** Text for an availability state, or null when nothing should be shown. */
export function getWeeklyAvailabilityLabel(
  availability: WeeklyAvailability | null | undefined
): WeeklyAvailabilityLabel | null {
  if (!availability) return null

  switch (availability.state) {
    case "available": {
      const { remaining, total } = availability
      if (!Number.isFinite(remaining) || !Number.isFinite(total) || remaining <= 0 || total <= 0) {
        return null
      }
      if (remaining === 1) return { text: "Last voucher available!", tone: "highlight" }
      if (remaining >= total) return { text: `${total} vouchers available this week`, tone: "highlight" }
      if (remaining / total <= LOW_STOCK_RATIO) {
        return { text: `Only ${remaining} vouchers left this week`, tone: "highlight" }
      }
      return { text: `${remaining} vouchers left this week`, tone: "highlight" }
    }
    case "sold_out":
      return {
        text: availability.replenishesMonday ? "All claimed this week \u2014 more Monday" : "All claimed this week",
        tone: "muted",
      }
    case "paused":
      return { text: "More vouchers coming soon", tone: "muted" }
    default:
      return null
  }
}

/** Paused and sold-out allocations must never be presented as claimable. */
export function isWeeklyAllocationBlocked(availability: WeeklyAvailability | null | undefined): boolean {
  return availability?.state === "paused" || availability?.state === "sold_out"
}
