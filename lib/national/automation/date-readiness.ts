/**
 * Promotion date and terms readiness for automated offers. Pure and safe to import in client components.
 *
 * Start and end dates are optional. Dates are used when the source states them and are never invented. Until
 * lifecycle monitoring is switched on, only an offer with a verified expiry can be published automatically; once it
 * is on, missing dates no longer block publication, because withdrawn or unverifiable offers are paused instead.
 * Known expired offers are always blocked.
 */

/** How a candidate's linked terms were handled during extraction. Absent on candidates extracted before Phase 3A. */
export type TermsStatus = "read" | "not_linked" | "unavailable" | "unmatched"

export type DateStatus =
  | "verified"
  | "changed"
  | "expired"
  | "open_ended"
  | "reconfirmation_required"
  | "terms_unavailable"
  | "not_established"

/** The date and terms fields of a candidate's `extracted` object that this module reads. */
export type DateFields = {
  starts_on?: string | null
  ends_on?: string | null
  open_ended?: boolean | null
  date_conflict?: boolean | null
  terms_status?: TermsStatus | null
  terms_source_url?: string | null
  terms_truncated?: boolean | null
  previous_starts_on?: string | null
  previous_ends_on?: string | null
  previous_verified_at?: string | null
}

export type DateAssessment = {
  status: DateStatus
  /** Promotion start stated by the source, or null when the source does not state one. */
  startsOn: string | null
  endsOn: string | null
  /** The expiry to publish with: the extracted one, or a preserved previously verified one. Never invented. */
  effectiveEndsOn: string | null
  /** A previously verified date kept for reference when the latest extraction omitted or changed it. */
  previousEndsOn: string | null
  previousStartsOn: string | null
  blockers: string[]
}

export const DATE_STATUS_LABEL: Record<DateStatus, string> = {
  verified: "Expiry verified",
  changed: "Expiry changed, needs review",
  expired: "Already expired",
  open_ended: "Stated as open-ended",
  reconfirmation_required: "Previous expiry needs reconfirming",
  terms_unavailable: "Terms page could not be read",
  not_established: "Expiry not established",
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function isoDate(value: unknown): string | null {
  return typeof value === "string" && ISO_DATE.test(value) ? value : null
}

/** A London calendar date at a London wall-clock time, as an ISO instant. */
export function londonInstant(date: string, time: "00:00:00" | "23:59:59"): string | null {
  if (!ISO_DATE.test(date)) return null
  const naive = new Date(`${date}T${time}Z`)
  if (Number.isNaN(naive.getTime())) return null
  const offsetPart = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", timeZoneName: "shortOffset" })
    .formatToParts(naive)
    .find((part) => part.type === "timeZoneName")?.value
  const match = offsetPart?.match(/GMT([+-]\d{1,2})?(?::(\d{2}))?/)
  const hours = match?.[1] ? Number(match[1]) : 0
  const minutes = match?.[2] ? Number(match[2]) * Math.sign(hours || 1) : 0
  return new Date(naive.getTime() - (hours * 60 + minutes) * 60_000).toISOString()
}

/** The London calendar date of an instant, as YYYY-MM-DD. */
export function londonDate(instant: string): string | null {
  const date = new Date(instant)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value
  return `${get("year")}-${get("month")}-${get("day")}`
}

/** A date-only expiry runs to the end of that day in Europe/London. */
export function hasExpired(endsOn: string, now: Date): boolean {
  const end = londonInstant(endsOn, "23:59:59")
  return end !== null && new Date(end).getTime() <= now.getTime()
}

export type LifecycleSettings = { auto_expiry_enabled: boolean; scheduled_scanning_enabled: boolean }

/**
 * The single rule for whether missing dates may stop blocking publication: lifecycle monitoring must be on and
 * scheduled scanning must be running to perform its checks. Every readiness path passes this to assessDates.
 */
export function datesOptional(settings: LifecycleSettings | null | undefined): boolean {
  return Boolean(settings?.auto_expiry_enabled && settings?.scheduled_scanning_enabled)
}

/**
 * Classifies a candidate's promotion dates and returns the requirements that hold it back from automatic
 * publication. Only a verified expiry that is unchanged from any previous verification, and still in the future,
 * passes.
 */
export function assessDates(
  fields: DateFields,
  now: Date,
  options: { lifecycleMonitoring?: boolean } = {},
): DateAssessment {
  const monitored = options.lifecycleMonitoring === true
  const startsOn = isoDate(fields.starts_on)
  const endsOn = isoDate(fields.ends_on)
  const previousEndsOn = isoDate(fields.previous_ends_on)
  const previousStartsOn = isoDate(fields.previous_starts_on)
  const blockers: string[] = []
  const result = (status: DateStatus, effectiveEndsOn: string | null = endsOn): DateAssessment => ({
    status,
    startsOn,
    endsOn,
    effectiveEndsOn,
    previousEndsOn: previousEndsOn && previousEndsOn !== endsOn ? previousEndsOn : null,
    previousStartsOn: previousStartsOn && previousStartsOn !== startsOn ? previousStartsOn : null,
    blockers: [...new Set(blockers)],
  })

  if (fields.date_conflict) blockers.push("expiry_before_start")

  if (endsOn) {
    if (startsOn && endsOn < startsOn) {
      blockers.push("expiry_before_start")
      return result("not_established")
    }
    if (hasExpired(endsOn, now)) {
      blockers.push("expired")
      return result("expired")
    }
    if (previousEndsOn && previousEndsOn !== endsOn) {
      // A fresh, explicit expiry replaces the old one once the offer is monitored; before that it needs review.
      if (!monitored) blockers.push("expiry_changed")
      return result("changed")
    }
    return result("verified")
  }

  // Terms that could not be read in full are a terms-capture problem, not a date one, so they still block.
  if (fields.terms_truncated) blockers.push("terms_truncated")
  if (fields.terms_status === "unavailable") blockers.push("terms_page_unavailable")

  if (previousEndsOn) {
    // A previously verified expiry is preserved rather than discarded when the latest page omits it.
    if (hasExpired(previousEndsOn, now)) {
      blockers.push("expired")
      return result("expired", previousEndsOn)
    }
    if (!monitored) blockers.push("expiry_reconfirmation_required")
    return result("reconfirmation_required", monitored ? previousEndsOn : null)
  }
  if (fields.terms_status === "unavailable") return result("terms_unavailable")
  if (fields.terms_status === "unmatched" && !monitored) blockers.push("terms_page_unmatched")
  if (fields.open_ended) {
    if (!monitored) blockers.push("open_ended_requires_monitoring")
    return result("open_ended")
  }
  // Dates are optional: the offer is published without one and lifecycle monitoring pauses it when withdrawn.
  if (!monitored) blockers.push("expiry_not_established")
  return result("not_established")
}
