import { randomUUID } from "node:crypto"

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

/**
 * Records a commercial tracking event. Never throws: tracking must not block a page view, registration or claim.
 * The columns added by the merchant pages migration are retried without when they are not installed yet.
 */
export async function recordMerchantEvent(event: MerchantEvent): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/lib/supabase/admin")
    const base = {
      id: randomUUID(),
      user_id: event.userId ?? null,
      offer_id: event.offerId ?? null,
      event_type: event.type,
      source: event.source ?? "web",
      event_key: randomUUID(),
      occurred_at: new Date().toISOString(),
    }
    const { error } = await supabaseAdmin.from("national_offer_events").insert({
      ...base,
      brand_id: event.brandId ?? null,
      visitor_id: cleanVisitorId(event.visitorId),
    })
    if (!error) return
    if (error.code === "42703" || error.code === "PGRST204") {
      const retry = await supabaseAdmin.from("national_offer_events").insert(base)
      if (!retry.error) return
      console.error("[merchant-events] Recording failed:", retry.error.message)
      return
    }
    console.error("[merchant-events] Recording failed:", error.message)
  } catch (error) {
    console.error("[merchant-events] Recording failed:", error instanceof Error ? error.message : "unknown error")
  }
}
