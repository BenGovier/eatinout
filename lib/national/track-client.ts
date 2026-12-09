// Browser-side Big Brands tracking. GTM receives only merchant slug and offer id, never personal data.
// No tracking cookie is set: pre-registration events are anonymous, and attribution after sign-up
// is carried by the selected merchant and offer in the return URL.

export type BigBrandsClientEvent =
  | "merchant_view"
  | "offer_click"
  | "registration_started"
  | "registration_completed"
  | "offer_claim"

export function trackBigBrandsEvent(type: BigBrandsClientEvent, merchantSlug: string, offerId?: string) {
  if (typeof window === "undefined") return

  const w = window as unknown as { dataLayer?: Record<string, unknown>[] }
  w.dataLayer = w.dataLayer || []
  w.dataLayer.push({ event: `big_brands_${type}`, merchant_slug: merchantSlug, ...(offerId ? { offer_id: offerId } : {}) })

  // Claims are written to the database by the claim endpoint itself.
  if (type === "offer_claim") return

  const payload = JSON.stringify({ type, merchantSlug, ...(offerId ? { offerId } : {}) })
  try {
    if (navigator.sendBeacon?.("/api/big-brands/events", new Blob([payload], { type: "application/json" }))) return
  } catch {
    // Fall through to fetch.
  }
  void fetch("/api/big-brands/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
    keepalive: true,
  }).catch(() => {})
}
