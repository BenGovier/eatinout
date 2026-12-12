import { publicImageUrl } from "@/lib/national/public-offer"
import type { DiscoveryMerchant } from "@/lib/national/discovery"
import { hasText, isMissingReviewDeadline, isOfferLive, liveWindowFilter } from "@/lib/national/public-offer-rules"

export const MERCHANT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const HOMEPAGE_HEADLINE_LIMIT = 2

const BRAND_LOOKUP_LIMIT = 500
const OFFER_LOOKUP_LIMIT = 5000

// Explicit public-safe columns only. Destinations, voucher codes, tracking and admin fields are never selected.
const BRAND_BASE_COLUMNS = "id, name, slug, description, logo_url"
const BRAND_IMAGE_COLUMNS = "main_image_url, main_image_small_url"
const OFFER_COLUMNS = "id, brand_id, title, deal_label, description, terms, offer_image_url, starts_at, ends_at"

type BrandRow = {
  id: string
  name: string
  slug: string | null
  description: string | null
  logo_url: string | null
  main_image_url?: string | null
  main_image_small_url?: string | null
}

type OfferRow = {
  id: string
  brand_id: string
  title: string | null
  deal_label: string | null
  description: string | null
  terms: string | null
  offer_image_url?: string | null
  starts_at: string | null
  ends_at: string | null
  review_due_at?: string | null
}

export const FEATURED_OFFER_LIMIT = 12

/** A live offer with authorised imagery, for the homepage savings carousel. */
export type FeaturedOffer = {
  id: string
  title: string
  deal_label: string
  image_url: string
  /** Eligibility and day restrictions from the offer's published terms. */
  restrictions: string | null
  brand: { name: string; slug: string; logo_url: string | null }
}

export type PublicMerchantOffer = {
  id: string
  title: string
  deal_label: string
  description: string | null
  terms: string | null
  /** Shown only when the offer has a confirmed end date; undated offers have none. */
  ends_at: string | null
}

export type PublicMerchantSummary = {
  id: string
  name: string
  slug: string
  logo_url: string | null
  main_image_url: string | null
  live_offer_count: number
  headline_offers: Pick<PublicMerchantOffer, "id" | "title" | "deal_label">[]
}

export type PublicMerchant = {
  id: string
  name: string
  slug: string
  description: string | null
  logo_url: string | null
  main_image_url: string | null
  offers: PublicMerchantOffer[]
}

export class MerchantDataError extends Error {}

type AdminClient = (typeof import("@/lib/supabase/admin"))["supabaseAdmin"]

async function getClient(): Promise<AdminClient> {
  // Imported lazily because the shared admin client throws while loading when credentials are missing.
  const { supabaseAdmin } = await import("@/lib/supabase/admin")
  return supabaseAdmin
}

const UNDEFINED_COLUMN = "42703"

/**
 * Selects brands including the main image columns, falling back to the base columns when the merchant pages
 * migration has not been applied yet, so pages keep working (without main images) during rollout.
 */
async function selectBrands(
  client: AdminClient,
  filter: (query: any) => any,
): Promise<BrandRow[]> {
  const withImages = await filter(
    client.from("national_brands").select(`${BRAND_BASE_COLUMNS}, ${BRAND_IMAGE_COLUMNS}`).eq("status", "active"),
  )
  if (!withImages.error) return (withImages.data ?? []) as BrandRow[]
  if (withImages.error.code !== UNDEFINED_COLUMN) throw new MerchantDataError(withImages.error.message)

  const base = await filter(client.from("national_brands").select(BRAND_BASE_COLUMNS).eq("status", "active"))
  if (base.error) throw new MerchantDataError(base.error.message)
  return (base.data ?? []) as BrandRow[]
}

async function selectLiveOffers(client: AdminClient, brandIds: string[], nowIso: string): Promise<OfferRow[]> {
  if (brandIds.length === 0) return []
  const lookup = (withReviewDeadline: boolean) =>
    client
      .from("national_offers")
      .select(withReviewDeadline ? `${OFFER_COLUMNS}, review_due_at` : OFFER_COLUMNS)
      .eq("publication_status", "published")
      .in("brand_id", brandIds)
      .lte("starts_at", nowIso)
      .or(liveWindowFilter(nowIso, withReviewDeadline))
      .limit(OFFER_LOOKUP_LIMIT)
  let { data, error } = await lookup(true)
  if (isMissingReviewDeadline(error)) ({ data, error } = await lookup(false))
  if (error) throw new MerchantDataError(error.message)
  return (data ?? []) as unknown as OfferRow[]
}

const collator = new Intl.Collator("en-GB", { sensitivity: "base", numeric: true })

export function compareOffers(a: { title: string; id: string }, b: { title: string; id: string }) {
  return collator.compare(a.title, b.title) || a.id.localeCompare(b.id)
}

export function toPublicOffers(rows: OfferRow[], now: number): PublicMerchantOffer[] {
  return rows
    .filter((o) => isOfferLive(o, now) && hasText(o.title) && hasText(o.deal_label))
    .map((o) => ({
      id: o.id,
      title: (o.title as string).trim(),
      deal_label: (o.deal_label as string).trim(),
      description: hasText(o.description) ? o.description : null,
      terms: hasText(o.terms) ? o.terms : null,
      ends_at: hasText(o.ends_at) ? o.ends_at : null,
    }))
    .sort(compareOffers)
}

function brandImage(brand: BrandRow, prefer: "small" | "large") {
  const small = publicImageUrl(brand.main_image_small_url)
  const large = publicImageUrl(brand.main_image_url)
  return prefer === "small" ? small ?? large : large ?? small
}

function isPublicBrand(brand: BrandRow): brand is BrandRow & { slug: string } {
  return hasText(brand.name) && hasText(brand.slug) && MERCHANT_SLUG_PATTERN.test(brand.slug)
}

/** Groups live offers by merchant. Merchants without a live offer are left out; missing imagery never excludes one. */
export function buildMerchantSummaries(brands: BrandRow[], offers: OfferRow[], now: number): PublicMerchantSummary[] {
  const offersByBrand = new Map<string, OfferRow[]>()
  for (const offer of offers) {
    const list = offersByBrand.get(offer.brand_id)
    if (list) list.push(offer)
    else offersByBrand.set(offer.brand_id, [offer])
  }

  const summaries: PublicMerchantSummary[] = []
  for (const brand of brands) {
    if (!isPublicBrand(brand)) continue
    const live = toPublicOffers(offersByBrand.get(brand.id) ?? [], now)
    if (live.length === 0) continue
    summaries.push({
      id: brand.id,
      name: brand.name.trim(),
      slug: brand.slug,
      logo_url: publicImageUrl(brand.logo_url),
      main_image_url: brandImage(brand, "small"),
      live_offer_count: live.length,
      headline_offers: live
        .slice(0, HOMEPAGE_HEADLINE_LIMIT)
        .map(({ id, title, deal_label }) => ({ id, title, deal_label })),
    })
  }
  return summaries.sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id))
}

/**
 * Live offers that have real imagery (the offer's own authorised image, else the merchant's main image),
 * interleaved one per merchant per round so a single brand cannot fill the carousel.
 */
export function buildFeaturedOffers(
  brands: BrandRow[],
  offers: OfferRow[],
  now: number,
  limit = FEATURED_OFFER_LIMIT,
): FeaturedOffer[] {
  const rowsById = new Map(offers.map((o) => [o.id, o]))
  const queues: FeaturedOffer[][] = []
  const publicBrands = brands
    .filter(isPublicBrand)
    .sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id))

  for (const brand of publicBrands) {
    const live = toPublicOffers(
      offers.filter((o) => o.brand_id === brand.id),
      now,
    )
    // The merchant's neutral main image comes first: offer creatives can advertise a different deal from this card.
    const neutralImage = brandImage(brand, "small")
    const queue: FeaturedOffer[] = []
    for (const offer of live) {
      const image = neutralImage ?? publicImageUrl(rowsById.get(offer.id)?.offer_image_url)
      if (!image) continue
      queue.push({
        id: offer.id,
        title: offer.title,
        deal_label: offer.deal_label,
        image_url: image,
        restrictions: offer.terms ? offer.terms.trim() : null,
        brand: { name: brand.name.trim(), slug: brand.slug, logo_url: publicImageUrl(brand.logo_url) },
      })
    }
    if (queue.length > 0) queues.push(queue)
  }

  const featured: FeaturedOffer[] = []
  for (let round = 0; featured.length < limit; round++) {
    let added = false
    for (const queue of queues) {
      if (round < queue.length && featured.length < limit) {
        featured.push(queue[round])
        added = true
      }
    }
    if (!added) break
  }
  return featured
}

async function loadPublicCatalogue(nowDate: Date) {
  const client = await getClient()
  const brands = await selectBrands(client, (q) => q.limit(BRAND_LOOKUP_LIMIT))
  const offers = await selectLiveOffers(
    client,
    brands.filter(isPublicBrand).map((b) => b.id),
    nowDate.toISOString(),
  )
  return { brands, offers }
}

export async function listMerchantSummaries(nowDate = new Date()): Promise<PublicMerchantSummary[]> {
  const { brands, offers } = await loadPublicCatalogue(nowDate)
  return buildMerchantSummaries(brands, offers, nowDate.getTime())
}

const UNDEFINED_TABLE = "42P01"
const TAG_LOOKUP_CHUNK = 200

/** Taxonomy keys per offer from the stored classification; an absent tags table yields no categories. */
async function selectOfferCategories(client: AdminClient, offerIds: string[]): Promise<Map<string, string[]>> {
  const byOffer = new Map<string, string[]>()
  if (offerIds.length === 0) return byOffer

  const tags = await client.from("tags").select("id, taxonomy_key").not("taxonomy_key", "is", null).eq("is_active", true)
  if (tags.error) {
    if (tags.error.code === UNDEFINED_COLUMN) return byOffer
    throw new MerchantDataError(tags.error.message)
  }
  const keyByTag = new Map(
    ((tags.data ?? []) as { id: string | number; taxonomy_key: string }[]).map((t) => [String(t.id), t.taxonomy_key]),
  )

  for (let i = 0; i < offerIds.length; i += TAG_LOOKUP_CHUNK) {
    const { data, error } = await client
      .from("national_offer_tags")
      .select("offer_id, tag_id")
      .in("offer_id", offerIds.slice(i, i + TAG_LOOKUP_CHUNK))
    if (error) {
      if (error.code === UNDEFINED_TABLE) return byOffer
      throw new MerchantDataError(error.message)
    }
    for (const row of (data ?? []) as { offer_id: string; tag_id: string | number }[]) {
      const key = keyByTag.get(String(row.tag_id))
      if (!key) continue
      const list = byOffer.get(row.offer_id)
      if (list) list.push(key)
      else byOffer.set(row.offer_id, [key])
    }
  }
  return byOffer
}

/** Every public merchant with all its live offers and their assigned categories, for client-side discovery. */
export async function listDiscoveryMerchants(nowDate = new Date()): Promise<DiscoveryMerchant[]> {
  const { brands, offers } = await loadPublicCatalogue(nowDate)
  const now = nowDate.getTime()
  const summaries = buildMerchantSummaries(brands, offers, now)
  const categories = await selectOfferCategories(
    await getClient(),
    offers.map((o) => o.id),
  )
  const brandById = new Map(brands.map((b) => [b.id, b]))

  return summaries.map((summary) => {
    const brand = brandById.get(summary.id) as BrandRow
    const live = toPublicOffers(
      offers.filter((o) => o.brand_id === brand.id),
      now,
    )
    return {
      id: summary.id,
      name: summary.name,
      slug: summary.slug,
      logo_url: summary.logo_url,
      main_image_url: summary.main_image_url,
      offers: live.map((offer) => ({
        id: offer.id,
        title: offer.title,
        deal_label: offer.deal_label,
        description: offer.description,
        categories: [...new Set(categories.get(offer.id) ?? [])].sort(),
      })),
    }
  })
}

/** Merchant summaries and carousel offers from one catalogue read, so both always agree on what is live. */
export async function listHomeCatalogue(
  nowDate = new Date(),
): Promise<{ merchants: PublicMerchantSummary[]; featuredOffers: FeaturedOffer[] }> {
  const { brands, offers } = await loadPublicCatalogue(nowDate)
  const now = nowDate.getTime()
  return { merchants: buildMerchantSummaries(brands, offers, now), featuredOffers: buildFeaturedOffers(brands, offers, now) }
}

/** Returns the merchant with every live offer, or null when no active merchant has the slug. */
export async function getMerchantBySlug(slug: string, nowDate = new Date()): Promise<PublicMerchant | null> {
  if (!MERCHANT_SLUG_PATTERN.test(slug)) return null
  const client = await getClient()
  const brands = await selectBrands(client, (q) => q.eq("slug", slug).limit(1))
  const brand = brands[0]
  if (!brand || !isPublicBrand(brand)) return null

  const offers = await selectLiveOffers(client, [brand.id], nowDate.toISOString())
  return {
    id: brand.id,
    name: brand.name.trim(),
    slug: brand.slug,
    description: hasText(brand.description) ? brand.description.trim() : null,
    logo_url: publicImageUrl(brand.logo_url),
    main_image_url: brandImage(brand, "large"),
    offers: toPublicOffers(offers, nowDate.getTime()),
  }
}

/** Resolves a legacy offer URL to its merchant slug, whether or not the offer is still live. */
export async function getMerchantSlugForOffer(offerId: string): Promise<string | null> {
  const client = await getClient()
  const { data: offer, error } = await client
    .from("national_offers")
    .select("brand_id")
    .eq("id", offerId)
    .maybeSingle<{ brand_id: string }>()
  if (error) throw new MerchantDataError(error.message)
  if (!offer) return null

  const { data: brand, error: brandError } = await client
    .from("national_brands")
    .select("slug")
    .eq("id", offer.brand_id)
    .eq("status", "active")
    .maybeSingle<{ slug: string | null }>()
  if (brandError) throw new MerchantDataError(brandError.message)
  return brand && hasText(brand.slug) && MERCHANT_SLUG_PATTERN.test(brand.slug) ? brand.slug : null
}
