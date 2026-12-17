// Browser-side Big Brands tracking. GTM receives only merchant slug and offer id, never personal data, and only loads
// with analytics consent (see app/layout.tsx). Each action is pushed to GTM once and stored once in the database;
// the two are separate stores, so nothing is double-counted. The database events carry no personal data; with
// analytics consent the server also sets a 30-day visitor cookie that credits shared links to later sign-ups and
// claims. Requests are sent in order so the first one sets that cookie before later ones need it.

import { browserHasAnalyticsConsent } from "@/lib/consent"
import type { ShareChannel } from "@/lib/national/offer-share"

const SHARED_VISIT_KEY = "eo_shared_via"
const EVENTS_ENDPOINT = "/api/big-brands/events"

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

let sendQueue: Promise<unknown> = Promise.resolve()

function sendEvent(payload: Record<string, unknown>) {
  const body = JSON.stringify(payload)
  sendQueue = sendQueue
    .catch(() => {})
    .then(() =>
      fetch(EVENTS_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true,
        credentials: "same-origin",
      }),
    )
    .catch(() => {})
}

/** Records an incoming visit from a shared offer link. */
export function trackSharedVisit(channel: ShareChannel, merchantSlug: string, offerId: string, offerLive: boolean) {
  if (typeof window === "undefined") return
  if (browserHasAnalyticsConsent()) {
    try {
      sessionStorage.setItem(SHARED_VISIT_KEY, channel)
    } catch {
      // Attribution is best effort.
    }
  }
  pushDataLayer({
    event: "big_brands_shared_visit",
    merchant_slug: merchantSlug,
    offer_id: offerId,
    shared_via: channel,
    offer_live: offerLive,
  })
  sendEvent({ type: "shared_visit", merchantSlug, offerId, channel })
}

/** GTM outcome values are unchanged ("completed", "cancelled", "failed"); the database uses precise ones. */
function storedShareOutcome(channel: ShareChannel, outcome: string) {
  if (channel === "whatsapp") return "opened"
  if (channel === "copy") return outcome === "completed" ? "copied" : "failed"
  return outcome === "completed" || outcome === "cancelled" ? outcome : "failed"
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
  sendEvent({ type: "offer_share", merchantSlug, offerId, channel, outcome: storedShareOutcome(channel, outcome) })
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
  sendEvent({ type, merchantSlug, ...(offerId ? { offerId } : {}) })
}
