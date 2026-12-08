export type PublicBigBrandOffer = {
  id: string
  title: string
  deal_label: string
  description: string | null
  terms: string | null
  /** Authorised promotional image, or null when the offer is published without one. */
  offer_image_url: string | null
  starts_at: string
  ends_at: string | null
  brand: { name: string; slug: string; logo_url: string }
}

function hasText(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim() !== ""
}

export function publicImageUrl(value: string | null | undefined): string | null {
  if (!hasText(value)) return null
  try {
    return new URL(value).protocol === "https:" ? value : null
  } catch {
    return null
  }
}

function normalise(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9£$€%]+/g, "")
}

/**
 * Returns the deal label only when it adds something the title does not already say,
 * so "2 for £10" is not printed twice on a card whose title is "2 for £10 pizzas".
 */
export function distinctDealLabel(title: string, dealLabel: string): string | null {
  if (!hasText(dealLabel)) return null
  const t = normalise(title)
  const d = normalise(dealLabel)
  if (!d || t.includes(d) || d.includes(t)) return null
  return dealLabel.trim()
}
