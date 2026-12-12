import { TAXONOMY, TAXONOMY_GROUPS, type TaxonomyEntry, type TaxonomyGroup } from "@/lib/national/classification/taxonomy"

/** Client-safe: pure filtering over the published catalogue. No network or AI calls. */

export type DiscoveryOffer = {
  id: string
  title: string
  deal_label: string
  description: string | null
  /** Taxonomy keys assigned to the offer (AI or admin). */
  categories: string[]
}

export type DiscoveryMerchant = {
  id: string
  name: string
  slug: string
  logo_url: string | null
  main_image_url: string | null
  offers: DiscoveryOffer[]
}

export type DiscoveryFilters = { query: string; categories: string[] }

export type MerchantMatch = { merchant: DiscoveryMerchant; offers: DiscoveryOffer[] }

export type CategoryFacet = TaxonomyEntry & { count: number; selected: boolean }

const ENTRY_BY_KEY = new Map(TAXONOMY.map((entry) => [entry.key, entry]))

export function normaliseText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9£%]+/g, " ")
    .trim()
}

export function searchTerms(query: string): string[] {
  const text = normaliseText(query)
  return text ? text.split(" ") : []
}

function haystack(merchant: DiscoveryMerchant, offer: DiscoveryOffer): string {
  const categoryNames = offer.categories.map((key) => ENTRY_BY_KEY.get(key)?.name ?? "")
  return normaliseText([merchant.name, offer.title, offer.deal_label, offer.description ?? "", ...categoryNames].join(" "))
}

/** Selected keys per group; unknown keys are ignored. */
function selectionsByGroup(categories: string[]): Map<TaxonomyGroup, Set<string>> {
  const byGroup = new Map<TaxonomyGroup, Set<string>>()
  for (const key of categories) {
    const entry = ENTRY_BY_KEY.get(key)
    if (!entry) continue
    const set = byGroup.get(entry.group) ?? new Set<string>()
    set.add(key)
    byGroup.set(entry.group, set)
  }
  return byGroup
}

/** Any selection within a group matches (OR); every group with a selection must match (AND). */
function matchesSelections(offer: DiscoveryOffer, byGroup: Map<TaxonomyGroup, Set<string>>, skip?: TaxonomyGroup) {
  for (const [group, keys] of byGroup) {
    if (group === skip) continue
    if (!offer.categories.some((key) => keys.has(key))) return false
  }
  return true
}

function matchesQuery(text: string, terms: string[]) {
  return terms.every((term) => text.includes(term))
}

export function hasActiveFilters(filters: DiscoveryFilters) {
  return searchTerms(filters.query).length > 0 || filters.categories.some((key) => ENTRY_BY_KEY.has(key))
}

/** Filters individual offers first, then groups the survivors into merchant cards. */
export function filterDiscovery(merchants: DiscoveryMerchant[], filters: DiscoveryFilters) {
  const terms = searchTerms(filters.query)
  const byGroup = selectionsByGroup(filters.categories)
  const matches: MerchantMatch[] = []
  let offerCount = 0
  for (const merchant of merchants) {
    const offers = merchant.offers.filter(
      (offer) => matchesSelections(offer, byGroup) && matchesQuery(haystack(merchant, offer), terms),
    )
    if (offers.length === 0) continue
    matches.push({ merchant, offers })
    offerCount += offers.length
  }
  return { matches, offerCount, merchantCount: matches.length }
}

/**
 * Counts, per category, the live offers that would match with the search and the other groups' selections.
 * Categories with no matching offer are omitted unless already selected, so a selection can always be cleared.
 */
export function categoryFacets(merchants: DiscoveryMerchant[], filters: DiscoveryFilters) {
  const terms = searchTerms(filters.query)
  const byGroup = selectionsByGroup(filters.categories)
  const selected = new Set(filters.categories)
  const counts = new Map<string, number>()

  for (const merchant of merchants) {
    for (const offer of merchant.offers) {
      if (!matchesQuery(haystack(merchant, offer), terms)) continue
      for (const key of new Set(offer.categories)) {
        const entry = ENTRY_BY_KEY.get(key)
        if (!entry || !matchesSelections(offer, byGroup, entry.group)) continue
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
  }

  return TAXONOMY_GROUPS.map((group) => ({
    group,
    facets: TAXONOMY.filter((entry) => entry.group === group)
      .map((entry) => ({ ...entry, count: counts.get(entry.key) ?? 0, selected: selected.has(entry.key) }))
      .filter((facet) => facet.count > 0 || facet.selected),
  })).filter((section) => section.facets.length > 0)
}
