import type { SupabaseClient } from "@supabase/supabase-js"
import { isMissingReviewDeadline, isOfferLive } from "@/lib/national/public-offer-rules"

/**
 * One main image per merchant.
 *
 *   automatic - the newest authorised image attached to one of the merchant's live offers. Automation may replace
 *               it and clears it when no live offer has authorised imagery, so out-of-date promotional artwork
 *               is not left on the merchant.
 *   manual    - uploaded by an administrator. It is locked: automation never replaces or clears it. Restoring
 *               automatic selection unlocks it again.
 */

export const MAIN_IMAGE_COLUMNS =
  "main_image_url, main_image_small_url, main_image_source, main_image_locked, main_image_automation_image_id, main_image_width, main_image_height, main_image_bytes, main_image_updated_at"

export type MainImageSource = "automatic" | "manual"

export type MainImageRow = {
  main_image_url: string | null
  main_image_small_url: string | null
  main_image_source: MainImageSource | null
  main_image_locked: boolean
  main_image_automation_image_id: string | null
  main_image_width: number | null
  main_image_height: number | null
  main_image_bytes: number | null
  main_image_updated_at: string | null
}

export type MainImageState = {
  url: string | null
  source: MainImageSource | null
  locked: boolean
  width: number | null
  height: number | null
  bytes: number | null
  updatedAt: string | null
}

export type LiveOfferImage = {
  offer_image_url: string | null
  publication_status: string | null
  starts_at: string | null
  ends_at: string | null
  review_due_at?: string | null
  source_id?: string | null
  offer_key?: string | null
}

export type AuthorisedImage = {
  id: string
  public_url: string
  width: number
  height: number
  bytes: number
  created_at: string
}

export type RefreshResult =
  | { status: "unavailable" | "not_found" | "locked" | "unchanged" | "cleared" }
  | { status: "selected"; image: AuthorisedImage }

const UNDEFINED_COLUMN = "42703"
const OFFER_LIMIT = 500

export function toMainImageState(row: MainImageRow): MainImageState {
  return {
    url: row.main_image_url,
    source: row.main_image_source,
    locked: row.main_image_locked,
    width: row.main_image_width,
    height: row.main_image_height,
    bytes: row.main_image_bytes,
    updatedAt: row.main_image_updated_at,
  }
}

/** A current observation linking an authorised image to the promotion it was matched to. */
export type ImageObservation = { source_id: string; offer_key: string; image_id: string }

const observationKey = (sourceId: string, offerKey: string) => `${sourceId}:${offerKey}`

/**
 * The newest authorised image belonging to a live, published offer, or null. An image belongs to an offer when the
 * scan matched it to that promotion, or (for historical offers) when it is still stored as the offer's image.
 */
export function pickAutomaticMainImage(
  offers: LiveOfferImage[],
  images: AuthorisedImage[],
  now: number,
  observations: ImageObservation[] = [],
): AuthorisedImage | null {
  const live = offers.filter((o) => o.publication_status === "published" && isOfferLive(o, now))
  const liveUrls = new Set(live.map((o) => o.offer_image_url).filter((url): url is string => Boolean(url)))
  const liveKeys = new Set(
    live.filter((o) => o.source_id && o.offer_key).map((o) => observationKey(o.source_id as string, o.offer_key as string)),
  )
  const matchedIds = new Set(
    observations.filter((o) => liveKeys.has(observationKey(o.source_id, o.offer_key))).map((o) => o.image_id),
  )
  const eligible = images.filter((image) => matchedIds.has(image.id) || liveUrls.has(image.public_url))
  eligible.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id))
  return eligible[0] ?? null
}

/** Finds the automatic candidate for a brand without changing anything. */
export async function findAutomaticMainImage(db: SupabaseClient, brandId: string, now = Date.now()) {
  const lookup = (withReviewDeadline: boolean) =>
    db
      .from("national_offers")
      .select(
        `offer_image_url, publication_status, starts_at, ends_at, source_id, offer_key${withReviewDeadline ? ", review_due_at" : ""}`,
      )
      .eq("brand_id", brandId)
      .eq("publication_status", "published")
      .limit(OFFER_LIMIT)
  let { data: offers, error: offersError } = await lookup(true)
  if (isMissingReviewDeadline(offersError)) ({ data: offers, error: offersError } = await lookup(false))
  if (offersError) throw new Error(`live offer image lookup failed: ${offersError.message}`)
  const liveOffers = ((offers ?? []) as unknown as LiveOfferImage[]).filter((o) => isOfferLive(o, now))
  if (liveOffers.length === 0) return null

  const { data: observed, error: observedError } = await db
    .from("national_offer_image_observations")
    .select("source_id, offer_key, image_id")
    .eq("brand_id", brandId)
    .is("superseded_at", null)
    .not("image_id", "is", null)
    .limit(OFFER_LIMIT)
  if (observedError) throw new Error(`image observation lookup failed: ${observedError.message}`)
  const liveKeys = new Set(
    liveOffers.filter((o) => o.source_id && o.offer_key).map((o) => observationKey(o.source_id as string, o.offer_key as string)),
  )
  const observations = ((observed ?? []) as ImageObservation[]).filter((o) =>
    liveKeys.has(observationKey(o.source_id, o.offer_key)),
  )

  const ids = [...new Set(observations.map((o) => o.image_id))]
  const urls = [...new Set(liveOffers.map((o) => o.offer_image_url).filter((url): url is string => Boolean(url)))]
  if (ids.length === 0 && urls.length === 0) return null

  const select = "id, public_url, width, height, bytes, created_at"
  const lookups = await Promise.all([
    ids.length > 0
      ? db.from("national_automation_images").select(select).eq("brand_id", brandId).eq("kind", "authorised_source").in("id", ids)
      : null,
    urls.length > 0
      ? db.from("national_automation_images").select(select).eq("brand_id", brandId).eq("kind", "authorised_source").in("public_url", urls)
      : null,
  ])
  const images = new Map<string, AuthorisedImage>()
  for (const lookup of lookups) {
    if (!lookup) continue
    if (lookup.error) throw new Error(`authorised image lookup failed: ${lookup.error.message}`)
    for (const image of (lookup.data ?? []) as AuthorisedImage[]) images.set(image.id, image)
  }

  return pickAutomaticMainImage(liveOffers, [...images.values()], now, observations)
}

/**
 * Re-selects the automatic main image. Every write is conditional on the image being unlocked, so a manual
 * upload that lands at the same moment is never overwritten.
 */
export async function refreshAutomaticMainImage(
  db: SupabaseClient,
  brandId: string,
  now = Date.now(),
): Promise<RefreshResult> {
  const { data: brand, error } = await db
    .from("national_brands")
    .select(`id, ${MAIN_IMAGE_COLUMNS}`)
    .eq("id", brandId)
    .maybeSingle<MainImageRow & { id: string }>()
  if (error) {
    if (error.code === UNDEFINED_COLUMN) return { status: "unavailable" }
    throw new Error(`brand main image lookup failed: ${error.message}`)
  }
  if (!brand) return { status: "not_found" }
  if (brand.main_image_locked) return { status: "locked" }

  const image = await findAutomaticMainImage(db, brandId, now)

  if (image && brand.main_image_source === "automatic" && brand.main_image_automation_image_id === image.id) {
    return { status: "unchanged" }
  }
  if (!image && !brand.main_image_url && !brand.main_image_source) return { status: "unchanged" }

  if (image) {
    // The database function only writes while the image is unlocked, so it cannot overwrite a manual upload.
    const { data: applied, error: rpcError } = await db.rpc("national_automation_set_brand_main_image", {
      p_brand_id: brandId,
      p_automation_image_id: image.id,
    })
    if (rpcError) throw new Error(`brand main image update failed: ${rpcError.message}`)
    return applied === true ? { status: "selected", image } : { status: "locked" }
  }

  const { data: updated, error: updateError } = await db
    .from("national_brands")
    .update({
      main_image_url: null,
      main_image_small_url: null,
      main_image_source: null,
      main_image_locked: false,
      main_image_automation_image_id: null,
      main_image_width: null,
      main_image_height: null,
      main_image_bytes: null,
      main_image_updated_at: new Date(now).toISOString(),
      main_image_updated_by: null,
    })
    .eq("id", brandId)
    .eq("main_image_locked", false)
    .select("id")
    .maybeSingle()
  if (updateError) throw new Error(`brand main image update failed: ${updateError.message}`)
  return updated ? { status: "cleared" } : { status: "locked" }
}
