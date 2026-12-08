import type { SupabaseClient } from "@supabase/supabase-js"
import type { VerifiedCandidate } from "./extraction"
import { storedArtworkUrl } from "./automation-reasons"
import { assessDates } from "./date-readiness"
import {
  downloadApprovedImage,
  fetchOwnStorageImage,
  findImageCandidates,
  optimiseToWebp,
  prepareLogoPng,
  renderArtworkPng,
  storeAutomationImage,
  type DownloadDeps,
} from "./images"

export const AUTOMATION_ACTOR = "system:national-automation"

type Extracted = VerifiedCandidate["extracted"]

export type PendingCandidate = {
  id: string
  offer_key: string
  content_hash: string
  matched_offer_id: string | null
  extracted: Extracted
  automation_reasons?: unknown
}

export type OfferPayload = {
  title: string
  deal_label: string | null
  description: string | null
  terms: string | null
  starts_at: string
  ends_at: string | null
  redemption_method: string | null
  offer_image_url: string | null
  promotion_start_confirmed: boolean
}

export type DestinationPayload = { destination_url: string | null; voucher_code: string | null }

export type AutomationSource = {
  id: string
  brand_id: string
  allowed_host: string
  image_reuse_authorised: boolean
}

export type AutomationBrand = { id: string; name: string; status: string | null; logo_url: string | null }

export type ApplyResult = {
  result: string
  offer_id: string | null
  published: boolean
  reasons: string[]
}

export type AutoPublishSummary = {
  published: number
  updated: number
  republished: number
  unchanged: number
  exceptions: number
  failed: number
}

export type AutoPublishDeps = {
  listPending(sourceId: string): Promise<PendingCandidate[]>
  flag(candidate: PendingCandidate, reasons: string[], artworkUrl?: string | null): Promise<void>
  apply(input: {
    runId: string
    leaseOwner: string
    sourceId: string
    candidate: PendingCandidate
    offer: OfferPayload
    destination: DestinationPayload
    publish: boolean
  }): Promise<ApplyResult>
  prepareImage(input: { brand: AutomationBrand; source: AutomationSource; offer: OfferPayload; markdown: string | null }): Promise<string | null>
}

/** A London calendar date at a London wall-clock time, as an ISO instant. */
export function londonInstant(date: string, time: "00:00:00" | "23:59:59"): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const naive = new Date(`${date}T${time}Z`)
  if (Number.isNaN(naive.getTime())) return null
  const offsetPart = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", timeZoneName: "shortOffset" })
    .formatToParts(naive)
    .find((part) => part.type === "timeZoneName")?.value
  const match = offsetPart?.match(/GMT([+-]\d{1,2})?(?::(\d{2}))?/)
  const hours = match?.[1] ? Number(match[1]) : 0
  const minutes = match?.[2] ? Number(match[2]) * Math.sign(hours || 1) : 0
  return new Date(naive.getTime() - (hours * 60 + minutes) * 60_000).toISOString()
}

/** The verified deal label, or one derived only from a verified discount or price. Never invented. */
export function deriveDealLabel(extracted: Extracted): string | null {
  const label = extracted.deal_label?.trim()
  if (label && label.length <= 40) return label
  if (extracted.discount_percent && extracted.discount_percent > 0 && extracted.discount_percent <= 100) {
    return `${extracted.discount_percent}% off`
  }
  const price = extracted.promotional_price?.trim()
  if (price && price.length <= 40) return price
  return null
}

/**
 * Maps a verified candidate onto the offer editor's fields. When the page gives no start date, the offer's
 * start is the moment it became available on EatinOut, and the audit records that the promotion's own start
 * was not confirmed.
 */
export function buildOfferPayload(
  extracted: Extracted,
  ctx: { pageUrl: string; now: Date; lifecycleMonitoring?: boolean },
): { offer: OfferPayload; destination: DestinationPayload; blockers: string[] } {
  const blockers: string[] = []
  const title = extracted.title.trim()
  if (title.length > 160) blockers.push("title_too_long")
  const description = extracted.description?.trim() || null
  if (description && description.length > 2000) blockers.push("description_too_long")
  const termsParts = [extracted.terms, extracted.location_restrictions, extracted.eligible_customers]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
  const terms = termsParts.length > 0 ? [...new Set(termsParts)].join("\n\n") : null
  if (terms && terms.length > 5000) blockers.push("terms_too_long")

  // Without lifecycle monitoring, automatic publication needs a verified, current, unchanged expiry. With it, dates
  // are optional; known expired offers are always held back. Held-back offers stay in the Approval Queue.
  const dates = assessDates(extracted, ctx.now, { lifecycleMonitoring: ctx.lifecycleMonitoring })
  blockers.push(...dates.blockers)

  const confirmedStart = extracted.starts_on ? londonInstant(extracted.starts_on, "00:00:00") : null
  const endsAt = dates.effectiveEndsOn ? londonInstant(dates.effectiveEndsOn, "23:59:59") : null
  const method = extracted.redemption_method
  const needsLink = method === "link" || method === "link_and_code"
  // The official offer page is itself the place to redeem when the page says "redeem online" without its own link.
  const destinationUrl = extracted.redemption_url ?? (needsLink ? ctx.pageUrl : null)

  return {
    offer: {
      title,
      deal_label: deriveDealLabel(extracted),
      description,
      terms,
      starts_at: confirmedStart ?? ctx.now.toISOString(),
      ends_at: endsAt,
      redemption_method: method,
      offer_image_url: null,
      promotion_start_confirmed: Boolean(confirmedStart),
    },
    destination: { destination_url: destinationUrl, voucher_code: extracted.voucher_code?.trim() || null },
    blockers,
  }
}

export function emptySummary(): AutoPublishSummary {
  return { published: 0, updated: 0, republished: 0, unchanged: 0, exceptions: 0, failed: 0 }
}

/**
 * Applies every pending candidate of a source. Candidates that fail any requirement stay in the Approval Queue
 * with their reasons. One candidate failing never stops the others.
 */
export async function autoPublishPending(
  deps: AutoPublishDeps,
  ctx: {
    runId: string
    leaseOwner: string
    source: AutomationSource
    brand: AutomationBrand
    pageUrl: string
    markdown: string | null
    publish: boolean
    now: Date
    lifecycleMonitoring?: boolean
  },
): Promise<AutoPublishSummary> {
  const summary = emptySummary()
  const pending = await deps.listPending(ctx.source.id)
  for (const candidate of pending) {
    try {
      const { offer, destination, blockers } = buildOfferPayload(candidate.extracted, {
        pageUrl: ctx.pageUrl,
        now: ctx.now,
        lifecycleMonitoring: ctx.lifecycleMonitoring,
      })
      if (candidate.matched_offer_id) blockers.unshift("possible_manual_duplicate")

      // Artwork is prepared even when the offer is held back, so the administrator sees it in the Approval Queue.
      // A previously prepared image for the same content is reused rather than rendered again.
      const imageUrl =
        storedArtworkUrl(candidate.automation_reasons) ??
        (await deps.prepareImage({ brand: ctx.brand, source: ctx.source, offer, markdown: ctx.markdown }).catch(() => null))
      if (!imageUrl) blockers.push("image_failed")
      if (!ctx.publish) blockers.push("auto_publication_disabled")
      if (blockers.length > 0) {
        await deps.flag(candidate, blockers, imageUrl)
        summary.exceptions += 1
        continue
      }

      const result = await deps.apply({
        runId: ctx.runId,
        leaseOwner: ctx.leaseOwner,
        sourceId: ctx.source.id,
        candidate,
        offer: { ...offer, offer_image_url: imageUrl },
        destination,
        publish: ctx.publish,
      })
      switch (result.result) {
        case "created":
        case "published":
          summary.published += 1
          break
        case "republished":
          summary.republished += 1
          break
        case "updated":
          summary.updated += 1
          break
        case "unchanged":
          summary.unchanged += 1
          break
        case "exception":
          summary.exceptions += 1
          break
        default:
          summary.failed += 1
          console.error("[national-automation] auto_publish_rejected", { candidate_id: candidate.id, result: result.result })
      }
    } catch (error) {
      summary.failed += 1
      console.error("[national-automation] auto_publish_failed", {
        candidate_id: candidate.id,
        message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      })
    }
  }
  return summary
}

/**
 * Prefers an image from the source page when an administrator has authorised reuse for that source; otherwise
 * generates original EatinOut artwork from the verified deal and the brand's saved logo.
 */
export async function prepareOfferImage(
  db: SupabaseClient,
  input: { brand: AutomationBrand; source: AutomationSource; offer: OfferPayload; markdown: string | null },
  deps: DownloadDeps & { renderArtwork?: typeof renderArtworkPng },
): Promise<string | null> {
  if (input.source.image_reuse_authorised && input.markdown) {
    for (const candidate of findImageCandidates(input.markdown, input.source.allowed_host, input.offer.title)) {
      const downloaded = await downloadApprovedImage(candidate.url, input.source.allowed_host, deps)
      if (!downloaded) continue
      const prepared = await optimiseToWebp(downloaded).catch(() => null)
      if (!prepared) continue
      const stored = await storeAutomationImage(db, {
        brandId: input.brand.id,
        kind: "authorised_source",
        image: prepared,
        sourceUrl: candidate.url,
      })
      return stored.url
    }
  }

  const logoBuffer = input.brand.logo_url ? await fetchOwnStorageImage(input.brand.logo_url, deps.fetch) : null
  const logoPng = logoBuffer ? await prepareLogoPng(logoBuffer).catch(() => null) : null
  const render = deps.renderArtwork ?? renderArtworkPng
  const png = await render({
    brandName: input.brand.name,
    dealLabel: input.offer.deal_label ?? input.offer.title,
    headline: input.offer.title,
    logoPng,
  })
  const prepared = await optimiseToWebp(png)
  const stored = await storeAutomationImage(db, {
    brandId: input.brand.id,
    kind: "generated_artwork",
    image: prepared,
    sourceUrl: null,
  })
  return stored.url
}

export function supabaseAutoPublishDeps(
  db: SupabaseClient,
  downloads: DownloadDeps,
): AutoPublishDeps {
  return {
    async listPending(sourceId) {
      const { data, error } = await db
        .from("national_offer_candidates")
        .select("id, offer_key, content_hash, matched_offer_id, extracted, automation_reasons")
        .eq("source_id", sourceId)
        .eq("review_status", "pending")
        .order("created_at", { ascending: true })
        .limit(50)
      if (error) throw new Error(`pending candidates lookup failed: ${error.message}`)
      return (data ?? []) as PendingCandidate[]
    },
    async flag(candidate, reasons, artworkUrl) {
      const stored: unknown[] = [...new Set(reasons)].slice(0, 20)
      if (artworkUrl && artworkUrl.length <= 1000) stored.push({ artwork_url: artworkUrl })
      const { error } = await db
        .from("national_offer_candidates")
        .update({ automation_status: "exception", automation_reasons: stored, automation_checked_at: new Date().toISOString() })
        .eq("id", candidate.id)
        .eq("review_status", "pending")
        .eq("content_hash", candidate.content_hash)
      if (error) throw new Error(`candidate flag failed: ${error.message}`)
    },
    async apply(input) {
      const { data, error } = await db.rpc("national_automation_apply_offer", {
        p_run_id: input.runId,
        p_lease_owner: input.leaseOwner,
        p_source_id: input.sourceId,
        p_candidate_id: input.candidate.id,
        p_expected_content_hash: input.candidate.content_hash,
        p_offer_key: input.candidate.offer_key,
        p_offer: input.offer,
        p_destination: input.destination,
        p_publish: input.publish,
      })
      if (error) throw new Error(`national_automation_apply_offer failed: ${error.message}`)
      const row = (Array.isArray(data) ? data[0] : data) as
        | { result: string; offer_id: string | null; published: boolean; reasons: unknown }
        | null
      if (!row) throw new Error("national_automation_apply_offer returned no row")
      return {
        result: row.result,
        offer_id: row.offer_id,
        published: row.published,
        reasons: Array.isArray(row.reasons) ? (row.reasons as string[]) : [],
      }
    },
    prepareImage: (input) => prepareOfferImage(db, input, downloads),
  }
}
