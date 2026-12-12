// Shared by the server (Open Graph metadata) and the browser (share actions). No personal data is included.

export const SHARE_SOURCE = "eatinout_share"
export const SHARE_CHANNELS = ["native", "whatsapp", "copy"] as const
export type ShareChannel = (typeof SHARE_CHANNELS)[number]

type ShareableOffer = { title: string; deal_label: string; ends_at: string | null }

const endsFormatter = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" })

export function offerPath(merchantSlug: string, offerId: string) {
  return `/big-brands/merchant/${encodeURIComponent(merchantSlug)}?offer=${encodeURIComponent(offerId)}`
}

/** The link always opens the offer inside EatinOut, never the merchant's own website. */
export function offerShareUrl(origin: string, merchantSlug: string, offerId: string, channel: ShareChannel) {
  const url = new URL(offerPath(merchantSlug, offerId), origin)
  url.searchParams.set("utm_source", SHARE_SOURCE)
  url.searchParams.set("utm_medium", channel)
  url.searchParams.set("utm_campaign", "offer_share")
  return url.toString()
}

export function offerHeadline(merchantName: string, offer: ShareableOffer) {
  const deal = offer.deal_label.trim() || offer.title.trim()
  return `${deal} at ${merchantName}`
}

export function offerShareText(merchantName: string, offer: ShareableOffer) {
  const ends = offer.ends_at ? ` Ends ${endsFormatter.format(new Date(offer.ends_at))}.` : ""
  return `Thought you'd like this: ${offerHeadline(merchantName, offer)}. It's free to unlock on EatinOut, with no card and no subscription.${ends}`
}

export function offerShareDescription(merchantName: string, offer: ShareableOffer) {
  const detail = offer.title.trim() && offer.title.trim() !== offer.deal_label.trim() ? `${offer.title.trim()}. ` : ""
  return `${detail}Unlock this ${merchantName} offer free with an EatinOut account. No card. No subscription.`.slice(0, 200)
}

export function sharedChannelFrom(params: URLSearchParams): ShareChannel | null {
  if (params.get("utm_source") !== SHARE_SOURCE) return null
  const medium = params.get("utm_medium")
  return (SHARE_CHANNELS as readonly string[]).includes(medium ?? "") ? (medium as ShareChannel) : "copy"
}
