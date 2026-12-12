import { createHash, randomUUID } from "node:crypto"

export const VISITOR_COOKIE = "eo_vid"
export const VISITOR_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/
/** The visitor cookie and share attribution both last 30 days (refreshed on activity, analytics consent only). */
export const VISITOR_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30
export const SHARE_ATTRIBUTION_WINDOW_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

export const MERCHANT_EVENT_TYPES = [
  "merchant_view",
  "offer_click",
  "registration_started",
  "registration_completed",
  "offer_claim",
  "offer_share",
  "shared_visit",
] as const

export type MerchantEventType = (typeof MERCHANT_EVENT_TYPES)[number]

export const SHARE_CHANNELS = ["whatsapp", "native", "copy"] as const
export type ShareChannel = (typeof SHARE_CHANNELS)[number]

/** whatsapp: the WhatsApp link was opened. native: the share menu outcome. copy: the link was copied (fallback). */
export const SHARE_OUTCOMES = ["opened", "completed", "cancelled", "failed", "copied"] as const
export type ShareOutcome = (typeof SHARE_OUTCOMES)[number]

export type ShareAttribution = {
  channel: ShareChannel
  brandId: string
  offerId: string
  sharedVisitAt: string
}

export type MerchantEvent = {
  type: MerchantEventType
  brandId?: string | null
  offerId?: string | null
  userId?: string | null
  visitorId?: string | null
  source?: string
  shareChannel?: ShareChannel | null
  metadata?: Record<string, string | boolean | null>
}

export function isMerchantEventType(value: unknown): value is MerchantEventType {
  return typeof value === "string" && (MERCHANT_EVENT_TYPES as readonly string[]).includes(value)
}

export function isShareChannel(value: unknown): value is ShareChannel {
  return typeof value === "string" && (SHARE_CHANNELS as readonly string[]).includes(value)
}

export function isShareOutcome(value: unknown): value is ShareOutcome {
  return typeof value === "string" && (SHARE_OUTCOMES as readonly string[]).includes(value)
}

export function cleanVisitorId(value: string | null | undefined): string | null {
  return typeof value === "string" && VISITOR_ID_PATTERN.test(value) ? value : null
}

/** Repeat events by the same person inside this window count once. */
export const DEDUPE_WINDOW_MINUTES: Partial<Record<MerchantEventType, number>> = {
  merchant_view: 30,
  offer_click: 30,
  shared_visit: 30,
  offer_share: 1,
}
/** Claims count once per person and offer; a verified registration counts once per account. */
const ONCE_PER_PERSON: ReadonlySet<MerchantEventType> = new Set(["offer_claim", "registration_completed"])

function eventSubject(event: MerchantEvent): string {
  if (event.type === "registration_completed") return ""
  const base = `${event.brandId ?? ""}|${event.offerId ?? ""}`
  if (event.type === "offer_share") return `${base}|${event.shareChannel ?? ""}|${event.metadata?.outcome ?? ""}`
  if (event.type === "shared_visit") return `${base}|${event.shareChannel ?? ""}`
  return base
}

/**
 * A deterministic key for events that should be counted once per person and time window, or null when the event is
 * always recorded (for example, an anonymous event without a visitor cookie).
 */
export function dedupeKey(event: MerchantEvent, now: Date): string | null {
  const person = event.userId ? `u:${event.userId}` : cleanVisitorId(event.visitorId) ? `v:${event.visitorId}` : null
  if (!person) return null
  const subject = eventSubject(event)
  if (ONCE_PER_PERSON.has(event.type)) return `${event.type}|${subject}|${person}`
  const window = DEDUPE_WINDOW_MINUTES[event.type]
  if (!window) return null
  const bucket = Math.floor(now.getTime() / (window * 60_000))
  return `${event.type}|${subject}|${person}|${bucket}`
}

function hashKey(key: string) {
  return createHash("sha256").update(key).digest("hex").slice(0, 48)
}

export function registrationEventKey(userId: string): string {
  return hashKey(`registration_completed||u:${userId}`)
}

/**
 * Records a commercial tracking event. Never throws: tracking must not block a page view, registration or claim.
 * Repeat events are de-duplicated with a deterministic event key (rejected by the unique index, and checked
 * beforehand so duplicates are skipped either way). Columns from later migrations are retried without when they are
 * not installed yet.
 */
export async function recordMerchantEvent(event: MerchantEvent, now: Date = new Date()): Promise<"recorded" | "duplicate" | "failed"> {
  try {
    const { supabaseAdmin } = await import("@/lib/supabase/admin")
    const dedupe = dedupeKey(event, now)
    const eventKey = dedupe ? hashKey(dedupe) : randomUUID()
    if (dedupe) {
      const existing = await supabaseAdmin.from("national_offer_events").select("id").eq("event_key", eventKey).limit(1)
      if (!existing.error && (existing.data ?? []).length > 0) return "duplicate"
    }
    const base = {
      id: randomUUID(),
      user_id: event.userId ?? null,
      offer_id: event.offerId ?? null,
      event_type: event.type,
      source: event.source ?? "web",
      event_key: eventKey,
      occurred_at: now.toISOString(),
    }
    const withPages = {
      ...base,
      brand_id: event.brandId ?? null,
      visitor_id: cleanVisitorId(event.visitorId),
      metadata: event.metadata ?? {},
    }
    const attempts = [{ ...withPages, share_channel: event.shareChannel ?? null }, withPages, base]
    for (const row of attempts) {
      const { error } = await supabaseAdmin.from("national_offer_events").insert(row)
      if (!error) return "recorded"
      if (error.code === "23505") return "duplicate"
      if (error.code !== "42703" && error.code !== "PGRST204") {
        console.error("[merchant-events] Recording failed:", error.message)
        return "failed"
      }
    }
    console.error("[merchant-events] Recording failed: required columns are missing")
    return "failed"
  } catch (error) {
    console.error("[merchant-events] Recording failed:", error instanceof Error ? error.message : "unknown error")
    return "failed"
  }
}

function windowStart(now: Date) {
  return new Date(now.getTime() - SHARE_ATTRIBUTION_WINDOW_DAYS * DAY_MS)
}

/** The visitor's most recent shared-link visit in the last 30 days (last-visit attribution), or null. */
export async function findVisitorShareAttribution(
  visitorId: string | null | undefined,
  now: Date = new Date(),
): Promise<ShareAttribution | null> {
  const visitor = cleanVisitorId(visitorId)
  if (!visitor) return null
  try {
    const { supabaseAdmin } = await import("@/lib/supabase/admin")
    const { data, error } = await supabaseAdmin
      .from("national_offer_events")
      .select("brand_id, offer_id, share_channel, occurred_at")
      .eq("visitor_id", visitor)
      .eq("event_type", "shared_visit")
      .gte("occurred_at", windowStart(now).toISOString())
      .order("occurred_at", { ascending: false })
      .limit(1)
    const row = !error ? data?.[0] : null
    if (!row || !isShareChannel(row.share_channel) || !row.brand_id || !row.offer_id) return null
    return { channel: row.share_channel, brandId: row.brand_id, offerId: row.offer_id, sharedVisitAt: row.occurred_at }
  } catch {
    return null
  }
}

/** The share attribution saved on the account's verified registration, while its shared visit is within 30 days. */
export async function findAccountShareAttribution(
  userId: string | null | undefined,
  now: Date = new Date(),
): Promise<ShareAttribution | null> {
  if (!userId) return null
  try {
    const { supabaseAdmin } = await import("@/lib/supabase/admin")
    const { data, error } = await supabaseAdmin
      .from("national_offer_events")
      .select("share_channel, metadata")
      .eq("event_key", registrationEventKey(userId))
      .limit(1)
    const row = !error ? data?.[0] : null
    const meta = (row?.metadata ?? {}) as Record<string, unknown>
    const sharedVisitAt = typeof meta.shared_visit_at === "string" ? meta.shared_visit_at : null
    if (!row || !isShareChannel(row.share_channel) || !sharedVisitAt) return null
    if (typeof meta.share_brand_id !== "string" || typeof meta.share_offer_id !== "string") return null
    if (new Date(sharedVisitAt) < windowStart(now)) return null
    return { channel: row.share_channel, brandId: meta.share_brand_id, offerId: meta.share_offer_id, sharedVisitAt }
  } catch {
    return null
  }
}

/** Last-visit attribution across this browser's visitor cookie and the account's registration. */
export async function resolveShareAttribution(
  { userId, visitorId }: { userId?: string | null; visitorId?: string | null },
  now: Date = new Date(),
): Promise<ShareAttribution | null> {
  const [visitor, account] = await Promise.all([
    findVisitorShareAttribution(visitorId, now),
    findAccountShareAttribution(userId, now),
  ])
  if (!visitor) return account
  if (!account) return visitor
  return new Date(visitor.sharedVisitAt) >= new Date(account.sharedVisitAt) ? visitor : account
}

export function attributionMetadata(attribution: ShareAttribution | null): Record<string, string> {
  if (!attribution) return {}
  return {
    share_brand_id: attribution.brandId,
    share_offer_id: attribution.offerId,
    shared_visit_at: attribution.sharedVisitAt,
  }
}

/** Whether this visitor shared the offer themselves in the last 30 days (their own link visits are excluded). */
export async function visitorSharedOffer(visitorId: string | null, offerId: string, now: Date = new Date()) {
  const visitor = cleanVisitorId(visitorId)
  if (!visitor) return false
  try {
    const { supabaseAdmin } = await import("@/lib/supabase/admin")
    const { data, error } = await supabaseAdmin
      .from("national_offer_events")
      .select("id")
      .eq("visitor_id", visitor)
      .eq("event_type", "offer_share")
      .eq("offer_id", offerId)
      .gte("occurred_at", windowStart(now).toISOString())
      .limit(1)
    return !error && (data ?? []).length > 0
  } catch {
    return false
  }
}

/**
 * Records the verified registration once per account, from the server at account creation (the email is verified
 * by one-time code before the account exists). Attribution comes from the visitor cookie, which is only present with
 * analytics consent. Never throws.
 */
export async function recordVerifiedRegistration({
  userId,
  visitorId,
  analyticsConsent,
  now = new Date(),
}: {
  userId: string
  visitorId: string | null | undefined
  analyticsConsent: boolean
  now?: Date
}) {
  const visitor = analyticsConsent ? cleanVisitorId(visitorId) : null
  const attribution = await findVisitorShareAttribution(visitor, now)
  return recordMerchantEvent(
    {
      type: "registration_completed",
      userId,
      visitorId: visitor,
      brandId: attribution?.brandId ?? null,
      offerId: attribution?.offerId ?? null,
      shareChannel: attribution?.channel ?? null,
      metadata: attributionMetadata(attribution),
      source: "server",
    },
    now,
  )
}

/**
 * The registration form reports which merchant and offer the person was unlocking. That fills in the merchant on the
 * server-recorded registration when it has none (an unattributed signup); it never creates a second registration.
 */
export async function addRegistrationContext(userId: string, brandId: string, offerId: string | null) {
  try {
    const { supabaseAdmin } = await import("@/lib/supabase/admin")
    await supabaseAdmin
      .from("national_offer_events")
      .update({ brand_id: brandId, offer_id: offerId })
      .eq("event_key", registrationEventKey(userId))
      .is("brand_id", null)
  } catch {
    // Context is best-effort.
  }
}
