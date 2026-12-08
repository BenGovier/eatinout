import type { ScrapeFn } from "./firecrawl"
import type { ExtractFn } from "./openai"
import { checkTarget, type HostResolver } from "./target-safety"
import { contentFingerprint, MIN_CONTENT_CHARS, normaliseContent } from "./fingerprint"
import {
  buildExtractionUserMessage,
  candidateContentHash,
  contentBudgetChars,
  EXTRACTION_SYSTEM_PROMPT,
  extractLinks,
  findTermsLinks,
  identityTokens,
  type TermsPage,
  MAX_LINKED_TERMS_PAGES,
  matchManualOffer,
  OPENAI_OUTPUT_SCHEMA,
  parseAndVerify,
  type VerifiedCandidate,
} from "./extraction"
import {
  estimateTokens,
  firecrawlCostPence,
  FIRECRAWL_CREDITS_RESERVED_PER_SCRAPE,
  openaiCostPence,
  type ProviderConfig,
} from "./provider-config"
import type { DispatchResult, ReserveInput, ReserveResult, SettleResult } from "./jobs"
import { emptyImageSyncSummary, offersFromCandidates, type ImagePage, type ImageSyncSummary } from "./image-sync"
import type { OfferForMatching } from "./official-images"

export type ScanSource = {
  id: string
  brand_id: string
  url: string
  allowed_host: string
  verified_at: string | null
  last_extracted_content_hash: string | null
  last_extraction_status: string | null
}

export type BrandContext = {
  brandName: string
  manualOffers: { id: string; title: string | null }[]
  /** Offer keys already known for the brand (automation offers and pending/approved candidates) with their titles. */
  knownOffers: { offerKey: string; title: string }[]
  /** Dates previously verified for each offer key (published automation offer, else latest approved candidate). */
  verifiedDates?: Record<string, VerifiedDates>
}

export type RecordExtractionInput = {
  runId: string
  leaseOwner: string
  sourceId: string
  expected: { url: string; allowed_host: string; brand_id: string; verified_at: string | null }
  scanStatus: "unchanged" | "changed" | "failed"
  httpStatus: number | null
  errorCode: string | null
  errorMessage: string | null
  contentHash: string | null
  evidenceExcerpt: string | null
  extractionStatus: "not_needed" | "succeeded" | "failed" | "skipped"
  candidates: {
    offer_key: string
    content_hash: string
    matched_offer_id: string | null
    extracted: VerifiedCandidate["extracted"]
    evidence: Record<string, string>
  }[]
}

export type RecordExtractionResult = {
  result: string
  sourceScanId: string | null
  candidatesNew: number
  candidatesChanged: number
  candidatesDuplicate: number
}

/** Everything the pipeline needs from the database. Production wraps the service-role functions. */
export type ScanStore = {
  reserve(input: ReserveInput): Promise<{ allowed: boolean; result: ReserveResult; usageId: string | null }>
  authorize(usageId: string, leaseOwner: string): Promise<{ allowed: boolean; result: DispatchResult }>
  settle(
    usageId: string,
    outcome:
      | { kind: "released" }
      | { kind: "committed"; provider: "firecrawl"; costPence: number; credits: number }
      | { kind: "committed"; provider: "openai"; costPence: number; inputTokens: number; outputTokens: number },
  ): Promise<SettleResult>
  brandContext(brandId: string): Promise<BrandContext>
  recordExtraction(input: RecordExtractionInput): Promise<RecordExtractionResult>
}

export type PipelineDeps = {
  store: ScanStore
  scrape: ScrapeFn
  extract: ExtractFn
  resolve: HostResolver
  config: ProviderConfig
  limits: { maxInputTokensPerExtraction: number; maxOutputTokensPerExtraction: number }
}

export type SourceScanSummary = {
  sourceId: string
  outcome: "recorded" | "lease_lost" | "source_changed"
  scanStatus: RecordExtractionInput["scanStatus"]
  extractionStatus: RecordExtractionInput["extractionStatus"]
  errorCode: string | null
  candidatesNew: number
  candidatesChanged: number
  candidatesDuplicate: number
  /** Reservations whose billing outcome is unknown and stay counted at their estimate. */
  unsettledUsageIds: string[]
  sourceScanId?: string | null
  /** Official image discovery results for this scan; absent when image sync is not wired in. */
  imageSync?: ImageSyncSummary
  /** Reprocessing only: the fresh extraction of the requested promotion, or null when the page no longer shows it. */
  reprocessMatch?: RecordExtractionInput["candidates"][number] | null
  /**
   * Lifecycle evidence from a successful scan. Absent for failed scrapes and changed pages that could not be
   * extracted, so those are never treated as a withdrawal.
   */
  check?: LifecycleCheck
  /** Offers paused as withdrawn by this source's lifecycle check. */
  withdrawn?: number
}

/**
 * `unchanged`: the page matches the last successful extraction, so every offer keeps its previous presence state.
 * `extracted`: a fresh extraction; `offerKeys` are the promotions it found. `complete` is false when the main page
 * was cut short for the token budget, in which case absent offers are not counted as missing.
 */
export type LifecycleCheck = { mode: "unchanged" | "extracted"; complete: boolean; offerKeys: string[] }

/**
 * Reprocessing one existing candidate. For a pending candidate whose content changed, the fresh version is held back
 * from the scan record (which would otherwise supersede it with a new row) so the caller can update the existing
 * candidate in place. A rejected candidate's fresh version is recorded normally, leaving the rejection untouched.
 */
export type ReprocessTarget = { offerKey: string; contentHash: string; mode: "pending" | "rejected" }

/** Readable text kept from a linked terms page. */
export const LINKED_PAGE_MAX_CHARS = 20_000
/** Terms links recorded per scan; links beyond MAX_LINKED_TERMS_PAGES are recorded as unavailable, not fetched. */
export const MAX_TERMS_LINKS = 10
/** Share of the extraction content budget always kept for the offer page itself. */
export const MIN_MAIN_PAGE_SHARE = 0.4

/**
 * Model input for one offer page. Promotion terms come first in the budget: the offer page keeps at least
 * MIN_MAIN_PAGE_SHARE, terms pages fill the rest, and only then does the offer page get any remaining space. A
 * terms page cut short here is marked truncated so its promotion is held back unless its expiry was still verified.
 */
export function prepareExtractionContent(mainMarkdown: string, termsPages: TermsPage[], budget: number): string {
  const minMain = Math.min(mainMarkdown.length, Math.floor(budget * MIN_MAIN_PAGE_SHARE))
  let room = Math.max(0, budget - minMain)
  const blocks: string[] = []
  for (const page of termsPages) {
    if (page.status !== "read" || !page.markdown) continue
    const context = page.context.slice(0, 200).replace(/"/g, "'")
    const block = `Linked terms page: ${page.url}\nLinked from: "${page.linkText}" near "${context}"\n\n${page.markdown}`
    const kept = block.slice(0, room)
    if (kept.length < block.length) page.truncated = true
    if (kept.length > 0) blocks.push(kept)
    room = Math.max(0, room - kept.length - 9)
  }
  const termsLength = blocks.reduce((sum, block) => sum + block.length + 9, 0)
  const main = mainMarkdown.slice(0, Math.max(minMain, budget - termsLength))
  return [main, ...blocks].join("\n\n---\n\n").slice(0, Math.max(budget, main.length))
}

/** A date verified on an earlier extraction or approval of the same offer. */
export type VerifiedDates = { startsOn: string | null; endsOn: string | null; verifiedAt: string | null }

/**
 * Records a previously verified date alongside a new extraction of the same offer. Dates are never copied into
 * `starts_on` / `ends_on`: the previous value is kept for display and for readiness, which holds the offer back
 * when the latest extraction omits or changes an expiry that was verified before.
 */
export function withPreviousDates(candidate: VerifiedCandidate, previous: VerifiedDates | undefined): VerifiedCandidate {
  if (!previous || (!previous.endsOn && !previous.startsOn)) return candidate
  const extracted = {
    ...candidate.extracted,
    previous_starts_on: previous.startsOn,
    previous_ends_on: previous.endsOn,
    previous_verified_at: previous.verifiedAt,
  }
  // The previous dates take part in the content hash only when they differ, so an unchanged offer is not
  // recorded as changed merely because its history is now attached.
  const differs = previous.endsOn !== candidate.extracted.ends_on || previous.startsOn !== candidate.extracted.starts_on
  return { ...candidate, extracted, contentHash: differs ? candidateContentHash(extracted) : candidate.contentHash }
}

/**
 * Fetches one linked page under its own budget reservation and the same host checks as the offer page.
 * Returns its markdown, or null on any refusal or failure (the scan then continues with the offer page only).
 */
async function scrapeLinkedPage(
  deps: PipelineDeps,
  input: { runId: string; leaseOwner: string; source: ScanSource; url: string; unsettled: string[]; index: number },
): Promise<string | null> {
  const { store, config } = deps
  const { runId, leaseOwner, source, url, unsettled, index } = input
  if (!config.firecrawlApiKey) return null
  const target = await checkTarget(url, source.allowed_host, deps.resolve)
  if (!target.ok) return null
  const reservation = await store.reserve({
    provider: "firecrawl",
    idempotencyKey: `scrape:${runId}:${source.id}:terms${index === 0 ? "" : `:${index}`}`,
    scanRunId: runId,
    sourceId: source.id,
    estimatedCredits: FIRECRAWL_CREDITS_RESERVED_PER_SCRAPE,
    estimatedCostPence: firecrawlCostPence(config, FIRECRAWL_CREDITS_RESERVED_PER_SCRAPE),
  })
  if (!reservation.allowed || !reservation.usageId) return null
  const usageId = reservation.usageId
  const auth = await store.authorize(usageId, leaseOwner)
  if (!auth.allowed) {
    await store.settle(usageId, { kind: "released" })
    return null
  }
  const scraped = await deps.scrape({ url: target.url, apiKey: config.firecrawlApiKey })
  if (scraped.kind === "not_charged") {
    await store.settle(usageId, { kind: "committed", provider: "firecrawl", costPence: 0, credits: 0 })
    return null
  }
  if (scraped.kind === "unknown") {
    unsettled.push(usageId)
    return null
  }
  await store.settle(usageId, {
    kind: "committed",
    provider: "firecrawl",
    costPence: firecrawlCostPence(config, scraped.credits),
    credits: scraped.credits,
  })
  if (scraped.finalUrl) {
    const final = await checkTarget(scraped.finalUrl, source.allowed_host, deps.resolve)
    if (!final.ok) return null
  }
  if (scraped.siteStatus !== null && (scraped.siteStatus < 200 || scraped.siteStatus >= 400)) return null
  return scraped.markdown
}

/** Similarity threshold above which a renamed title is treated as the same offer (keeps its existing key). */
export const RENAME_SIMILARITY = 0.6

function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0
  const setB = new Set(b)
  const intersection = a.filter((token) => setB.has(token)).length
  return intersection / new Set([...a, ...b]).size
}

/**
 * When a title is reworded ("Pizza Tuesday deal" -> "Tuesday pizza deal for students") the exact offer key
 * changes. Reuse the key of a known offer of the same brand whose identifying words overlap strongly, so the
 * change becomes a 'changed' candidate rather than a duplicate 'new' one. Each known key is used at most once.
 */
export function reconcileOfferKeys(candidates: VerifiedCandidate[], known: BrandContext["knownOffers"]): VerifiedCandidate[] {
  const knownKeys = new Set(known.map((offer) => offer.offerKey))
  const claimed = new Set(candidates.filter((c) => knownKeys.has(c.offerKey)).map((c) => c.offerKey))
  return candidates.map((candidate) => {
    if (knownKeys.has(candidate.offerKey)) return candidate
    const tokens = identityTokens(candidate.extracted.title)
    let best: { key: string; score: number } | null = null
    for (const offer of known) {
      if (claimed.has(offer.offerKey)) continue
      const score = jaccard(tokens, identityTokens(offer.title))
      if (score >= RENAME_SIMILARITY && (!best || score > best.score)) best = { key: offer.offerKey, score }
    }
    if (!best) return candidate
    claimed.add(best.key)
    return { ...candidate, offerKey: best.key }
  })
}

/**
 * Scans one leased source: validate target, reserve -> authorize -> scrape -> settle, verify the final URL,
 * fingerprint, and only when the content changed since the last successful extraction reserve -> authorize ->
 * extract -> settle, then verify evidence and record. Any failure is recorded as failed and never advances the
 * last successful extraction fingerprint. Never throws for provider problems; database errors propagate.
 */
export async function scanSource(
  deps: PipelineDeps,
  input: {
    runId: string
    leaseOwner: string
    source: ScanSource
    reprocess?: ReprocessTarget
    /**
     * Records a complete fresh extraction for lifecycle monitoring. Called before the scan record, because the
     * scan record releases the source lease that the lifecycle check requires. Returns offers paused as withdrawn.
     */
    onCheck?: (check: LifecycleCheck) => Promise<number>
    /**
     * Official image sync for a successfully scraped page, changed or unchanged. `offers` is the fresh extraction
     * when there is one, otherwise null (the sync then matches the source's live offers). Never called for a failed
     * scrape, so existing images are kept. Runs before the scan record for the same lease reason as `onCheck`.
     */
    onImages?: (page: ImagePage, offers: OfferForMatching[] | null) => Promise<ImageSyncSummary | void>
  },
): Promise<SourceScanSummary> {
  const { store, config } = deps
  const { runId, leaseOwner, source } = input
  const unsettled: string[] = []
  const expected = { url: source.url, allowed_host: source.allowed_host, brand_id: source.brand_id, verified_at: source.verified_at }
  let imagePage: ImagePage | null = null
  let imageOffers: OfferForMatching[] | null = null

  const record = async (
    partial: Omit<RecordExtractionInput, "runId" | "leaseOwner" | "sourceId" | "expected" | "candidates"> & {
      candidates?: RecordExtractionInput["candidates"]
    },
    reprocessMatch?: RecordExtractionInput["candidates"][number] | null,
    check?: LifecycleCheck,
  ): Promise<SourceScanSummary> => {
    let withdrawn = 0
    if (input.onCheck && check?.mode === "extracted" && check.complete) {
      try {
        withdrawn = await input.onCheck(check)
      } catch (error) {
        console.error("[national-automation] lifecycle_check_failed", {
          source_id: source.id,
          message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
        })
      }
    }
    let imageSync: ImageSyncSummary | undefined
    if (input.onImages) {
      if (!imagePage || partial.scanStatus === "failed") {
        imageSync = emptyImageSyncSummary("scan_failed")
      } else {
        try {
          imageSync = (await input.onImages(imagePage, imageOffers)) ?? undefined
        } catch (error) {
          imageSync = emptyImageSyncSummary("error")
          console.error("[national-automation] official_image_sync_failed", {
            source_id: source.id,
            message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
          })
        }
      }
    }
    const res = await store.recordExtraction({
      runId,
      leaseOwner,
      sourceId: source.id,
      expected,
      candidates: [],
      ...partial,
      errorMessage: partial.errorMessage ? partial.errorMessage.slice(0, 500) : null,
    })
    return {
      sourceId: source.id,
      outcome: res.result === "lease_lost" ? "lease_lost" : res.result === "source_changed" ? "source_changed" : "recorded",
      scanStatus: partial.scanStatus,
      extractionStatus: partial.extractionStatus,
      errorCode: partial.errorCode,
      candidatesNew: res.candidatesNew,
      candidatesChanged: res.candidatesChanged,
      candidatesDuplicate: res.candidatesDuplicate,
      unsettledUsageIds: unsettled,
      sourceScanId: res.sourceScanId,
      ...(imageSync ? { imageSync } : {}),
      ...(input.reprocess ? { reprocessMatch: reprocessMatch ?? null } : {}),
      ...(check ? { check } : {}),
      ...(withdrawn ? { withdrawn } : {}),
    }
  }
  const fail = (errorCode: string, httpStatus: number | null = null, errorMessage: string | null = null) =>
    record({ scanStatus: "failed", httpStatus, errorCode, errorMessage, contentHash: null, evidenceExcerpt: null, extractionStatus: "skipped" })

  if (!config.firecrawlApiKey) return fail("provider_not_configured")

  const target = await checkTarget(source.url, source.allowed_host, deps.resolve)
  if (!target.ok) return fail(target.code)

  // ---- Firecrawl -------------------------------------------------------------------------------
  const scrapeReservation = await store.reserve({
    provider: "firecrawl",
    idempotencyKey: `scrape:${runId}:${source.id}`,
    scanRunId: runId,
    sourceId: source.id,
    estimatedCredits: FIRECRAWL_CREDITS_RESERVED_PER_SCRAPE,
    estimatedCostPence: firecrawlCostPence(config, FIRECRAWL_CREDITS_RESERVED_PER_SCRAPE),
  })
  if (!scrapeReservation.allowed || !scrapeReservation.usageId) return fail(scrapeReservation.result)
  const scrapeUsage = scrapeReservation.usageId

  const scrapeAuth = await store.authorize(scrapeUsage, leaseOwner)
  if (!scrapeAuth.allowed) {
    await store.settle(scrapeUsage, { kind: "released" })
    return fail(scrapeAuth.result)
  }

  const scraped = await deps.scrape({ url: target.url, apiKey: config.firecrawlApiKey })
  if (scraped.kind === "not_charged") {
    await store.settle(scrapeUsage, { kind: "committed", provider: "firecrawl", costPence: 0, credits: 0 })
    return fail(scraped.code, scraped.httpStatus)
  }
  if (scraped.kind === "unknown") {
    unsettled.push(scrapeUsage)
    return fail(scraped.code, scraped.httpStatus)
  }
  await store.settle(scrapeUsage, {
    kind: "committed",
    provider: "firecrawl",
    costPence: firecrawlCostPence(config, scraped.credits),
    credits: scraped.credits,
  })

  if (scraped.finalUrl) {
    const final = await checkTarget(scraped.finalUrl, source.allowed_host, deps.resolve)
    if (!final.ok) return fail(final.code === "unapproved_host" ? "redirect_unapproved" : final.code, scraped.siteStatus)
  }
  if (scraped.siteStatus !== null && (scraped.siteStatus < 200 || scraped.siteStatus >= 400)) {
    return fail("site_error", scraped.siteStatus)
  }

  const normalised = normaliseContent(scraped.markdown)
  if (normalised.length < MIN_CONTENT_CHARS) return fail("content_incomplete", scraped.siteStatus)
  const excerpt = normalised.slice(0, 2000)
  imagePage = { html: scraped.html ?? null, rawHtml: scraped.rawHtml ?? null, ogImage: scraped.ogImage ?? null, pageUrl: scraped.finalUrl ?? target.url }

  // ---- Promotion terms pages (bounded) -------------------------------------------------------------
  // Each promotion's own terms link is followed, up to MAX_LINKED_TERMS_PAGES per scan under the usual budget
  // reservations. A link that cannot be fetched (budget, host checks, provider failure, or over the per-scan cap)
  // is kept as "unavailable" so the promotion it belongs to is held back rather than published without its terms.
  const pageUrl = scraped.finalUrl ?? target.url
  const links = extractLinks(scraped.markdown, pageUrl)
  const termsPages: TermsPage[] = []
  for (const [index, link] of findTermsLinks(scraped.markdown, pageUrl, source.allowed_host).slice(0, MAX_TERMS_LINKS).entries()) {
    const fetched =
      index < MAX_LINKED_TERMS_PAGES
        ? await scrapeLinkedPage(deps, { runId, leaseOwner, source, url: link.url, unsettled, index })
        : null
    termsPages.push({
      url: link.url,
      linkText: link.text,
      context: link.context,
      status: fetched ? "read" : "unavailable",
      markdown: fetched ? fetched.slice(0, LINKED_PAGE_MAX_CHARS) : null,
      truncated: Boolean(fetched && fetched.length > LINKED_PAGE_MAX_CHARS),
    })
  }
  // Change detection covers the promotion terms as well as the offer page, so a terms-only change (for example a
  // new expiry date) is extracted again. With no terms links the fingerprint is the offer page's, as before.
  const fingerprint =
    termsPages.length === 0
      ? contentFingerprint(normalised)
      : contentFingerprint(
          [normalised, ...termsPages.map((page) => `${page.url}\n${page.markdown ? normaliseContent(page.markdown) : "unavailable"}`)].join("\n---\n"),
        )

  if (source.last_extraction_status === "succeeded" && source.last_extracted_content_hash === fingerprint) {
    return record({
      scanStatus: "unchanged",
      httpStatus: scraped.siteStatus,
      errorCode: null,
      errorMessage: null,
      contentHash: fingerprint,
      evidenceExcerpt: excerpt,
      extractionStatus: "not_needed",
    }, undefined, { mode: "unchanged", complete: true, offerKeys: [] })
  }

  const changedButNotExtracted = (errorCode: string, extractionStatus: "failed" | "skipped") =>
    record({
      scanStatus: "changed",
      httpStatus: scraped.siteStatus,
      errorCode,
      errorMessage: null,
      contentHash: fingerprint,
      evidenceExcerpt: excerpt,
      extractionStatus,
    })

  // ---- OpenAI ----------------------------------------------------------------------------------
  if (!config.openaiApiKey) return changedButNotExtracted("provider_not_configured", "skipped")

  const brand = await store.brandContext(source.brand_id)
  const overhead = EXTRACTION_SYSTEM_PROMPT.length + buildExtractionUserMessage({ brandName: brand.brandName, pageUrl: target.url, content: "" }).length
  const pageContent = prepareExtractionContent(
    scraped.markdown,
    termsPages,
    contentBudgetChars(deps.limits.maxInputTokensPerExtraction, overhead),
  )
  const user = buildExtractionUserMessage({ brandName: brand.brandName, pageUrl: target.url, content: pageContent })
  const estimatedInputTokens = estimateTokens(EXTRACTION_SYSTEM_PROMPT) + estimateTokens(user)
  const maxOutputTokens = deps.limits.maxOutputTokensPerExtraction

  const aiReservation = await store.reserve({
    provider: "openai",
    idempotencyKey: `extract:${runId}:${source.id}:${fingerprint}`,
    scanRunId: runId,
    sourceId: source.id,
    estimatedInputTokens,
    maxOutputTokens,
    estimatedCostPence: openaiCostPence(config, estimatedInputTokens, maxOutputTokens),
  })
  if (!aiReservation.allowed || !aiReservation.usageId) return changedButNotExtracted(aiReservation.result, "skipped")
  const aiUsage = aiReservation.usageId

  const aiAuth = await store.authorize(aiUsage, leaseOwner)
  if (!aiAuth.allowed) {
    await store.settle(aiUsage, { kind: "released" })
    return changedButNotExtracted(aiAuth.result, "skipped")
  }

  const extracted = await deps.extract({
    apiKey: config.openaiApiKey,
    model: config.openaiModel,
    system: EXTRACTION_SYSTEM_PROMPT,
    user,
    schema: OPENAI_OUTPUT_SCHEMA,
    maxOutputTokens,
  })
  if (extracted.kind === "not_charged") {
    await store.settle(aiUsage, { kind: "committed", provider: "openai", costPence: 0, inputTokens: 0, outputTokens: 0 })
    return changedButNotExtracted(extracted.code, "failed")
  }
  if (extracted.kind === "unknown") {
    unsettled.push(aiUsage)
    return changedButNotExtracted(extracted.code, "failed")
  }
  await store.settle(aiUsage, {
    kind: "committed",
    provider: "openai",
    costPence: openaiCostPence(config, extracted.inputTokens, extracted.outputTokens),
    inputTokens: extracted.inputTokens,
    outputTokens: extracted.outputTokens,
  })
  if (extracted.refusal) return changedButNotExtracted("ai_refused", "failed")
  if (extracted.truncated) return changedButNotExtracted("ai_output_truncated", "failed")

  const parsed = parseAndVerify(extracted.content, {
    brandId: source.brand_id,
    normalisedContent: normalised,
    rawContent: scraped.markdown,
    allowedHost: source.allowed_host,
    pageUrl,
    links,
    termsPages,
  })
  if (!parsed.ok) return changedButNotExtracted(parsed.code, "failed")

  const candidates = reconcileOfferKeys(parsed.candidates, brand.knownOffers)
    .slice(0, 25)
    .map((candidate) => withPreviousDates(candidate, brand.verifiedDates?.[candidate.offerKey]))
    .map((candidate) => ({
      offer_key: candidate.offerKey,
      content_hash: candidate.contentHash,
      matched_offer_id: matchManualOffer(candidate.extracted.title, brand.manualOffers),
      extracted: candidate.extracted,
      evidence: candidate.evidence,
    }))

  const reprocessTarget = input.reprocess
  const match = reprocessTarget
    ? (candidates.find((candidate) => candidate.offer_key === reprocessTarget.offerKey) ?? null)
    : null
  imageOffers = offersFromCandidates(candidates)
  const holdBack = Boolean(
    reprocessTarget && match && reprocessTarget.mode === "pending" && match.content_hash !== reprocessTarget.contentHash,
  )
  return record(
    {
      scanStatus: "changed",
      httpStatus: scraped.siteStatus,
      errorCode: null,
      errorMessage: null,
      contentHash: fingerprint,
      evidenceExcerpt: excerpt,
      extractionStatus: "succeeded",
      candidates: holdBack ? candidates.filter((candidate) => candidate !== match) : candidates,
    },
    match,
    {
      mode: "extracted",
      // The main page leads the extraction content, so it was read in full only if the content starts with all of it.
      complete: pageContent.startsWith(scraped.markdown) && parsed.candidates.length <= 25,
      offerKeys: candidates.map((candidate) => candidate.offer_key),
    },
  )
}
