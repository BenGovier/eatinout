export const OFFER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function hasText(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim() !== ""
}

type LiveWindow = { starts_at: string | null; ends_at: string | null; review_due_at?: string | null }

/**
 * An offer is live between its start and its confirmed expiry. Without a confirmed expiry it is live only until its
 * internal review deadline. `review_due_at` is never shown to customers; it only hides the offer once it passes.
 * `undefined` means the column was not read (database not yet migrated), which keeps the previous behaviour.
 */
export function isOfferLive(offer: LiveWindow, now: number) {
  if (!hasText(offer.starts_at)) return false
  const startsAt = Date.parse(offer.starts_at)
  if (Number.isNaN(startsAt) || startsAt > now) return false
  if (hasText(offer.ends_at)) {
    const endsAt = Date.parse(offer.ends_at)
    return !Number.isNaN(endsAt) && endsAt > now
  }
  if (!hasText(offer.review_due_at)) return true
  const dueAt = Date.parse(offer.review_due_at)
  return !Number.isNaN(dueAt) && dueAt > now
}

/** PostgREST `or` filter matching the same window as `isOfferLive`. */
export function liveWindowFilter(nowIso: string, withReviewDeadline: boolean) {
  if (!withReviewDeadline) return `ends_at.is.null,ends_at.gt."${nowIso}"`
  return `ends_at.gt."${nowIso}",and(ends_at.is.null,or(review_due_at.is.null,review_due_at.gt."${nowIso}"))`
}

/** True when a query failed only because the review-deadline migration has not been applied yet. */
export function isMissingReviewDeadline(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false
  return (error.code === "42703" || error.code === "PGRST204") && /review_due_at/.test(error.message ?? "")
}
