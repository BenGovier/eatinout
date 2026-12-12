// Browser-side Big Brands tracking. GTM receives only merchant slug and offer id, never personal data.
// No tracking cookie is set: pre-registration events are anonymous, and attribution after sign-up
// is carried by the selected merchant and offer in the return URL.
// Sharing is GTM-only: the stored event types are fixed by a database constraint. When a visit arrives from a shared
// link, the share channel is kept in this tab's sessionStorage and attached to later GTM events (registration, claim).

import type { ShareChannel } from "@/lib/national/offer-share"

const SHARED_VISIT_KEY = "eo_shared_via"

function pushDataLayer(entry: Record<string, unknown>) {
  const w = window as unknown as { dataLayer?: Record<string, unknown>[] }
  w.dataLayer = w.dataLayer || []
  w.dataLayer.push(entry)
}

function sharedAttribution(): { shared_via?: string } {
  try {
    const channel = sessionStorage.getItem(SHARED_VISIT_KEY)
    return channel ? { shared_via: channel } : {}
  } catch {
    return {}
  }
}

/** Records an incoming visit from a shared offer link. */
export function trackSharedVisit(channel: ShareChannel, merchantSlug: string, offerId: string, offerLive: boolean) {
  if (typeof window === "undefined") return
  try {
    sessionStorage.setItem(SHARED_VISIT_KEY, channel)
  } catch {
    // Attribution is best effort.
  }
  pushDataLayer({
    event: "big_brands_shared_visit",
    merchant_slug: merchantSlug,
    offer_id: offerId,
    shared_via: channel,
    offer_live: offerLive,
  })
}

/** Records a share attempt. outcome is "completed", "cancelled" or "failed". */
export function trackOfferShare(channel: ShareChannel, merchantSlug: string, offerId: string, outcome: string) {
  if (typeof window === "undefined") return
  pushDataLayer({
    event: "big_brands_offer_share",
    merchant_slug: merchantSlug,
    offer_id: offerId,
    share_channel: channel,
    share_outcome: outcome,
  })
}

export type BigBrandsClientEvent =
  | "merchant_view"
  | "offer_click"
  | "registration_started"
  | "registration_completed"
  | "offer_claim"

export function trackBigBrandsEvent(type: BigBrandsClientEvent, merchantSlug: string, offerId?: string) {
  if (typeof window === "undefined") return

  pushDataLayer({
    event: `big_brands_${type}`,
    merchant_slug: merchantSlug,
    ...(offerId ? { offer_id: offerId } : {}),
    ...sharedAttribution(),
  })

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
