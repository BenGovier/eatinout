import type { SupabaseClient } from "@supabase/supabase-js"
import { downloadApprovedImage, storeAutomationImage, type DownloadDeps } from "./images"
import {
  discoverPageImages,
  imageHostAllowed,
  inspectOfficialImage,
  matchImagesToOffers,
  prepareOfficialVariants,
  sha256Text,
  type ImageMatch,
  type OfferForMatching,
} from "./official-images"

/** The scraped page an image sync works from. Only successful scrapes reach the sync. */
export type ImagePage = { html: string | null; ogImage: string | null; pageUrl: string }

/** Upper bound on image downloads per source scan, so a page full of images cannot exhaust the run. */
export const MAX_IMAGE_DOWNLOADS_PER_SCAN = 8

export type ImageSyncOutcome =
  | "recorded_only"
  | "updated"
  | "unchanged"
  | "stored"
  | "download_failed"
  | "rejected_image"
  | "download_cap"
  | "error"
  | (string & {})

export type ImageSyncSummary = {
  discovered: number
  matched: number
  urlChanges: number
  contentChanges: number
  offersUpdated: number
  outcomes: Record<string, ImageSyncOutcome>
}

export type ImageSyncStore = {
  source(sourceId: string): Promise<{
    id: string
    brand_id: string
    allowed_host: string
    image_hosts: string[]
    image_reuse_authorised: boolean
  } | null>
  /** Live automation offers of this source (used when the scan did not extract fresh candidates). */
  liveOffers(sourceId: string): Promise<OfferForMatching[]>
  observe(input: {
    sourceId: string
    offerKey: string
    match: ImageMatch
    pageUrl: string
  }): Promise<{ observationId: string; urlChanged: boolean; contentSha256: string | null; imageId: string | null }>
  /** Downloads from the verified host, checks the artwork, prepares both variants and stores them (deduplicated). */
  fetchAndStore(input: { brandId: string; url: string; host: string }): Promise<
    { ok: true; imageId: string; contentSha256: string } | { ok: false; code: "download_failed" | "rejected_image" }
  >
  attach(observationId: string, contentSha256: string, imageId: string): Promise<boolean>
  setOfferImage(sourceId: string, offerKey: string, imageId: string): Promise<string>
}

const emptySummary = (): ImageSyncSummary => ({
  discovered: 0,
  matched: 0,
  urlChanges: 0,
  contentChanges: 0,
  offersUpdated: 0,
  outcomes: {},
})

/**
 * Discovers official promotional artwork on a successfully scraped page, records its provenance, and when the
 * source authorises reuse keeps a stored copy current and shows it on the matching live automation offer.
 *
 * Runs on unchanged pages too: artwork often changes while the promotional text does not. A changed URL is detected
 * from the observation history, and a changed file at the same URL from its content hash. Every failure is contained
 * per image and leaves the image an offer already shows in place; a failed scrape never reaches this function.
 */
export async function syncOfficialImages(
  store: ImageSyncStore,
  input: { sourceId: string; page: ImagePage; offers: OfferForMatching[] | null },
): Promise<ImageSyncSummary> {
  const summary = emptySummary()
  const source = await store.source(input.sourceId)
  if (!source) return summary
  const policy = { allowedHost: source.allowed_host, imageHosts: source.image_hosts ?? [] }
  const images = discoverPageImages({ ...input.page, policy })
  summary.discovered = images.length
  if (images.length === 0) return summary

  const offers = input.offers ?? (await store.liveOffers(source.id))
  if (offers.length === 0) return summary
  const matches = matchImagesToOffers(images, offers, { pageUrl: input.page.pageUrl })
  summary.matched = matches.size

  let downloads = 0
  for (const [offerKey, match] of matches) {
    try {
      const observed = await store.observe({ sourceId: source.id, offerKey, match, pageUrl: input.page.pageUrl })
      if (observed.urlChanged) summary.urlChanges += 1
      // Provenance is recorded for every match; nothing is copied or shown without the source's authorisation.
      if (!source.image_reuse_authorised) {
        summary.outcomes[offerKey] = "recorded_only"
        continue
      }
      let host: string
      try {
        host = new URL(match.image.url).hostname
      } catch {
        summary.outcomes[offerKey] = "rejected_image"
        continue
      }
      if (!imageHostAllowed(host, policy)) {
        summary.outcomes[offerKey] = "rejected_image"
        continue
      }
      if (downloads >= MAX_IMAGE_DOWNLOADS_PER_SCAN) {
        summary.outcomes[offerKey] = "download_cap"
        if (observed.imageId) {
          const result = await store.setOfferImage(source.id, offerKey, observed.imageId)
          if (result === "updated") summary.offersUpdated += 1
        }
        continue
      }
      downloads += 1
      const fresh = await store.fetchAndStore({ brandId: source.brand_id, url: match.image.url, host })
      if (!fresh.ok) {
        summary.outcomes[offerKey] = fresh.code
        // The previously stored copy, if any, stays on the offer.
        continue
      }
      const contentChanged = await store.attach(observed.observationId, fresh.contentSha256, fresh.imageId)
      if (contentChanged) summary.contentChanges += 1
      const result = await store.setOfferImage(source.id, offerKey, fresh.imageId)
      if (result === "updated") summary.offersUpdated += 1
      summary.outcomes[offerKey] = result
    } catch (error) {
      summary.outcomes[offerKey] = "error"
      console.error("[national-automation] official_image_sync_failed", {
        source_id: source.id,
        message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      })
    }
  }
  return summary
}

/** Production store: service-role queries and the image functions from 20261212120000_national_official_images.sql. */
export function supabaseImageSyncStore(db: SupabaseClient, downloads: DownloadDeps): ImageSyncStore {
  return {
    async source(sourceId) {
      const { data, error } = await db
        .from("national_offer_sources")
        .select("id, brand_id, allowed_host, image_hosts, image_reuse_authorised")
        .eq("id", sourceId)
        .maybeSingle()
      if (error) throw new Error(`image sync source unavailable: ${error.message}`)
      return data as Awaited<ReturnType<ImageSyncStore["source"]>>
    },
    async liveOffers(sourceId) {
      const { data, error } = await db
        .from("national_offers")
        .select("offer_key, title")
        .eq("source_id", sourceId)
        .eq("origin", "automation")
        .neq("publication_status", "archived")
        .not("offer_key", "is", null)
        .limit(50)
      if (error) throw new Error(`image sync offers unavailable: ${error.message}`)
      return ((data ?? []) as { offer_key: string; title: string | null }[])
        .filter((row) => row.title)
        .map((row) => ({ offerKey: row.offer_key, title: row.title as string, urls: [] }))
    },
    async observe({ sourceId, offerKey, match, pageUrl }) {
      const { data, error } = await db.rpc("national_automation_observe_image", {
        p_source_id: sourceId,
        p_offer_key: offerKey,
        p_image_url: match.image.url,
        p_image_url_sha256: sha256Text(match.image.url),
        p_page_url: pageUrl,
        p_method: match.image.method,
        p_basis: match.basis,
        p_alt_text: match.image.alt,
        p_heading: match.image.heading,
      })
      if (error) throw new Error(`image observation failed: ${error.message}`)
      const row = (Array.isArray(data) ? data[0] : data) as {
        observation_id: string
        url_changed: boolean
        content_sha256: string | null
        image_id: string | null
      }
      return { observationId: row.observation_id, urlChanged: row.url_changed, contentSha256: row.content_sha256, imageId: row.image_id }
    },
    async fetchAndStore({ brandId, url, host }) {
      const buffer = await downloadApprovedImage(url, host, downloads)
      if (!buffer) return { ok: false, code: "download_failed" }
      const check = await inspectOfficialImage(buffer)
      if (!check.ok) return { ok: false, code: "rejected_image" }
      const { large, small } = await prepareOfficialVariants(buffer)
      const stored = await storeAutomationImage(db, { brandId, kind: "authorised_source", image: large, small, sourceUrl: url })
      if (!stored.id) throw new Error("stored image has no id")
      return { ok: true, imageId: stored.id, contentSha256: large.sha256 }
    },
    async attach(observationId, contentSha256, imageId) {
      const { data, error } = await db.rpc("national_automation_attach_observed_image", {
        p_observation_id: observationId,
        p_content_sha256: contentSha256,
        p_image_id: imageId,
      })
      if (error) throw new Error(`image attach failed: ${error.message}`)
      return data === true
    },
    async setOfferImage(sourceId, offerKey, imageId) {
      const { data, error } = await db.rpc("national_automation_set_offer_image", {
        p_source_id: sourceId,
        p_offer_key: offerKey,
        p_image_id: imageId,
      })
      if (error) throw new Error(`offer image refresh failed: ${error.message}`)
      return String(data)
    },
  }
}

/** Offers to match from a fresh extraction: title plus the promotion's own redemption and terms URLs. */
export function offersFromCandidates(
  candidates: { offer_key: string; extracted: { title: string; redemption_url: string | null; terms_source_url?: string | null } }[],
): OfferForMatching[] {
  return candidates.map((candidate) => ({
    offerKey: candidate.offer_key,
    title: candidate.extracted.title,
    urls: [candidate.extracted.redemption_url, candidate.extracted.terms_source_url ?? null].filter(
      (url): url is string => typeof url === "string" && url.startsWith("https://"),
    ),
  }))
}
