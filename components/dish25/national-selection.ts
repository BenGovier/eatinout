import type { FeaturedOffer, PublicMerchantSummary } from "@/lib/national/merchants"

export type Dish25Brand = { id: string; name: string; slug: string; logoUrl: string; logoScale: number }

export type Dish25Highlight = {
  id: string
  title: string
  dealLabel: string
  imageUrl: string
  restrictions: string | null
  brandName: string
  brandSlug: string
  brandLogoUrl: string | null
}

// Campaign display order. Names are matched loosely so catalogue naming ("Prezzo" vs "Prezzo Italian") still ranks.
const PRIORITY: string[][] = [
  ["pizzaexpress"],
  ["millerandcarter"],
  ["tgifridays", "tgifriday", "fridays"],
  ["zizzi"],
  ["askitalian", "ask"],
  ["harvester"],
  ["lasiguanas"],
  ["frankieandbennys", "frankieandbenny"],
  ["timhortons"],
  ["hungryhorse"],
  ["prezzoitalian", "prezzo"],
  ["stonehouse", "stonehousepizzaandcarvery"],
]

// Transparent wordmarks carry extra built-in margin; these scales bring them level with the full-bleed tiles.
const LOGO_SCALE: Record<string, number> = {
  pizzaexpress: 1.12,
  zizzi: 1.1,
  timhortons: 1.12,
  prezzo: 1.14,
  prezzoitalian: 1.14,
  stonehouse: 1.2,
  stonehousepizzaandcarvery: 1.2,
}

function normalise(name: string) {
  return name
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]/g, "")
}

function rank(name: string) {
  const key = normalise(name)
  const index = PRIORITY.findIndex((aliases) => aliases.includes(key))
  return index === -1 ? Number.POSITIVE_INFINITY : index
}

const collator = new Intl.Collator("en-GB", { sensitivity: "base" })

/** Same visibility rule as the homepage: active brands with at least one live public offer and a logo. */
export function selectNationalBrands(merchants: PublicMerchantSummary[]): Dish25Brand[] {
  const seen = new Set<string>()
  const brands: Dish25Brand[] = []
  for (const merchant of merchants) {
    if (seen.has(merchant.id) || merchant.live_offer_count < 1 || !merchant.logo_url) continue
    seen.add(merchant.id)
    brands.push({
      id: merchant.id,
      name: merchant.name,
      slug: merchant.slug,
      logoUrl: merchant.logo_url,
      logoScale: LOGO_SCALE[normalise(merchant.name)] ?? 1,
    })
  }
  return brands.sort((a, b) => rank(a.name) - rank(b.name) || collator.compare(a.name, b.name))
}

/** Up to `limit` live offers with imagery, one per brand, following the brand display order. */
export function selectHighlights(offers: FeaturedOffer[], brands: Dish25Brand[], limit = 8): Dish25Highlight[] {
  const order = new Map(brands.map((brand, index) => [brand.slug, index]))
  const used = new Set<string>()
  return offers
    .filter((offer) => order.has(offer.brand.slug))
    .sort((a, b) => (order.get(a.brand.slug) as number) - (order.get(b.brand.slug) as number))
    .filter((offer) => {
      if (used.has(offer.brand.slug)) return false
      used.add(offer.brand.slug)
      return true
    })
    .slice(0, limit)
    .map((offer) => ({
      id: offer.id,
      title: offer.title,
      dealLabel: offer.deal_label,
      imageUrl: offer.image_url,
      restrictions: offer.restrictions,
      brandName: offer.brand.name,
      brandSlug: offer.brand.slug,
      brandLogoUrl: offer.brand.logo_url,
    }))
}
