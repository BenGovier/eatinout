import { createHash, randomUUID } from "node:crypto"

export const VISITOR_COOKIE = "eo_vid"
export const VISITOR_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/

export const MERCHANT_EVENT_TYPES = [
  "merchant_view",
  "offer_click",
  "registration_started",
  "registration_completed",
  "offer_claim",
] as const

export type MerchantEventType = (typeof MERCHANT_EVENT_TYPES)[number]

export type MerchantEvent = {
  type: MerchantEventType
  brandId?: string | null
  offerId?: string | null
  userId?: string | null
  visitorId?: string | null
  source?: string
}

export function isMerchantEventType(value: unknown): value is MerchantEventType {
  return typeof value === "string" && (MERCHANT_EVENT_TYPES as readonly string[]).includes(value)
}

export function cleanVisitorId(value: string | null | undefined): string | null {
  return typeof value === "string" && VISITOR_ID_PATTERN.test(value) ? value : null
}

/** Repeat views and clicks by the same person inside this window count once. Claims count once per person and offer. */
export const DEDUPE_WINDOW_MINUTES: Partial<Record<MerchantEventType, number>> = {
  merchant_view: 30,
  offer_click: 30,
}
const ONCE_PER_PERSON: ReadonlySet<MerchantEventType> = new Set(["offer_claim", "registration_completed"])

/**
 * A deterministic key for events that should be counted once per person and time window, or null when the event is
 * always recorded (for example, an anonymous event without a visitor cookie).
 */
export function dedupeKey(event: MerchantEvent, now: Date): string | null {
  const person = event.userId ? `u:${event.userId}` : cleanVisitorId(event.visitorId) ? `v:${event.visitorId}` : null
  if (!person) return null
  const subject = `${event.brandId ?? ""}|${event.offerId ?? ""}`
  if (ONCE_PER_PERSON.has(event.type)) return `${event.type}|${subject}|${person}`
  const window = DEDUPE_WINDOW_MINUTES[event.type]
  if (!window) return null
  const bucket = Math.floor(now.getTime() / (window * 60_000))
  return `${event.type}|${subject}|${person}|${bucket}`
}

function hashKey(key: string) {
  return createHash("sha256").update(key).digest("hex").slice(0, 48)
}

/**
 * Records a commercial tracking event. Never throws: tracking must not block a page view, registration or claim.
 * Repeat events are de-duplicated with a deterministic event key (rejected by the unique index once installed, and
 * checked beforehand so duplicates are skipped either way). Columns from the merchant pages migration are retried
 * without when they are not installed yet.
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
    const { error } = await supabaseAdmin.from("national_offer_events").insert({
      ...base,
      brand_id: event.brandId ?? null,
      visitor_id: cleanVisitorId(event.visitorId),
    })
    if (!error) return "recorded"
    if (error.code === "23505") return "duplicate"
    if (error.code === "42703" || error.code === "PGRST204") {
      const retry = await supabaseAdmin.from("national_offer_events").insert(base)
      if (!retry.error) return "recorded"
      if (retry.error.code === "23505") return "duplicate"
      console.error("[merchant-events] Recording failed:", retry.error.message)
      return "failed"
    }
    console.error("[merchant-events] Recording failed:", error.message)
    return "failed"
  } catch (error) {
    console.error("[merchant-events] Recording failed:", error instanceof Error ? error.message : "unknown error")
    return "failed"
  }
}
