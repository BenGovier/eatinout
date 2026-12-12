import { TAXONOMY } from "@/lib/national/classification/taxonomy"
import type { DiscoveryMerchant, DiscoveryOffer } from "@/lib/national/discovery"
import type { PublicMerchantSummary } from "@/lib/national/merchants"

/** Client-safe: ranks other merchants' live offers by shared stored categories. No network or AI calls. */

export const RECOMMENDATION_LIMIT = 4

const ENTRY_BY_KEY = new Map(TAXONOMY.map((entry) => [entry.key, entry]))
// Cuisine is the strongest signal of "you might like this"; deal mechanics and occasions refine the order.
const GROUP_WEIGHT = { food: 3, occasion: 2, deal: 1 } as const

const collator = new Intl.Collator("en-GB", { sensitivity: "base", numeric: true })

function categoryWeight(key: string) {
  const entry = ENTRY_BY_KEY.get(key)
  return entry ? GROUP_WEIGHT[entry.group] : 0
}

function offerScore(offer: DiscoveryOffer, wanted: Set<string>) {
  let score = 0
  for (const key of new Set(offer.categories)) if (wanted.has(key)) score += categoryWeight(key)
  return score
}

/** Category names to show on an offer: cuisine and occasion first; deal types repeat the visible price. */
export function displayCategories(keys: string[], limit = 3): string[] {
  const order = { food: 0, occasion: 1, deal: 2 } as const
  return [...new Set(keys)]
    .map((key) => ENTRY_BY_KEY.get(key))
    .filter((entry): entry is NonNullable<typeof entry> => !!entry && entry.group !== "deal")
    .sort((a, b) => order[a.group] - order[b.group] || collator.compare(a.name, b.name))
    .slice(0, limit)
    .map((entry) => entry.name)
}

/**
 * Other merchants whose live offers share categories with the current merchant's offers, best match first.
 * Each card's headlines are that merchant's best-matching offers; merchants with no overlap are left out.
 */
export function recommendMerchants(
  catalogue: DiscoveryMerchant[],
  currentMerchantId: string,
  limit = RECOMMENDATION_LIMIT,
): PublicMerchantSummary[] {
  const current = catalogue.find((merchant) => merchant.id === currentMerchantId)
  const wanted = new Set(current?.offers.flatMap((offer) => offer.categories) ?? [])
  if (wanted.size === 0) return []

  const ranked: { summary: PublicMerchantSummary; score: number }[] = []
  for (const merchant of catalogue) {
    if (merchant.id === currentMerchantId) continue
    const matches = merchant.offers
      .map((offer) => ({ offer, score: offerScore(offer, wanted) }))
      .filter((match) => match.score > 0)
      .sort((a, b) => b.score - a.score || collator.compare(a.offer.title, b.offer.title))
    if (matches.length === 0) continue

    ranked.push({
      score: matches[0].score * 10 + Math.min(matches.length, 5),
      summary: {
        id: merchant.id,
        name: merchant.name,
        slug: merchant.slug,
        logo_url: merchant.logo_url,
        main_image_url: merchant.main_image_url,
        live_offer_count: merchant.offers.length,
        headline_offers: matches.slice(0, 2).map(({ offer }) => ({
          id: offer.id,
          title: offer.title,
          deal_label: offer.deal_label,
        })),
      },
    })
  }

  return ranked
    .sort((a, b) => b.score - a.score || collator.compare(a.summary.name, b.summary.name))
    .slice(0, limit)
    .map((entry) => entry.summary)
}
