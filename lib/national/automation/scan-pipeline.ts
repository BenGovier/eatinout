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
  type PromotionPage,
  findPromotionLinks,
  prioritisePromotionLinks,
  MAX_LINKED_PROMOTION_PAGES,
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
import sharp from "sharp"
import {
  ANALYSIS_MIN_EDGE,
  downloadAnalysisImage,
  imageTextSections,
  prepareAnalysisImage,
  selectAnalysisImages,
  sha256Buffer,
  sliceScreenshot,
  transcribeImages,
  transcriptionKey,
  TRANSCRIPTION_OUTPUT_SCHEMA,
  TRANSCRIPTION_SYSTEM_PROMPT,
  visualSourceFor,
  type AnalysisImage,
  type TranscriptionStore,
  type VisionCall,
  type VisualSource,
} from "./visual-extraction"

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
  /** Offer keys with a candidate awaiting review, so their detail pages are fetched first. */
  reviewOfferKeys?: string[]
}

/** Linked promotion detail pages handled in one scan. Stored with the image summary for the scan history. */
export type LinkedPromotionSummary = {
  discovered: number
  scanned: number
  unavailable: number
  overBudget: number
  overLimit: number
  /** Pages not read, for administrator review. */
  skipped: { url: string; reason: PromotionPage["reason"] }[]
  /** The enrichment extraction over the detail pages. Core offers from the listing page never depend on it. */
  enrichment?: "succeeded" | "failed" | "over_budget" | "over_time" | "not_needed"
  /** True when any detail page was not read in full or enrichment did not succeed; nothing is withdrawn then. */
  incomplete?: boolean
}

export function summariseLinkedPromotions(
  pages: PromotionPage[],
  enrichment: NonNullable<LinkedPromotionSummary["enrichment"]> = "not_needed",
): LinkedPromotionSummary {
  const read = pages.filter((page) => page.status === "read")
  return {
    enrichment,
    incomplete:
      pages.some((page) => page.status !== "read" || page.truncated) ||
      (read.length > 0 && enrichment !== "succeeded"),
    discovered: pages.length,
    scanned: pages.filter((page) => page.status === "read").length,
    unavailable: pages.filter((page) => page.reason === "unavailable").length,
    overBudget: pages.filter((page) => page.reason === "over_budget").length,
    overLimit: pages.filter((page) => page.reason === "over_limit").length,
    skipped: pages
      .filter((page) => page.status !== "read")
      .slice(0, 10)
      .map((page) => ({ url: page.url.slice(0, 200), reason: page.reason })),
  }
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
  limits: {
    maxInputTokensPerExtraction: number
    maxOutputTokensPerExtraction: number
    /** Estimated spend one merchant scan may use including linked-page enrichment. Defaults to SCAN_ALLOWANCE_PENCE. */
    scanAllowancePence?: number
  }
  /**
   * Visual offer extraction (reading promotional artwork). Absent or null: the scan reads page text only, exactly
   * as before. `transcriptions` caches readings by image content hash; null disables the cache.
   */
  visual?: { fetch: typeof fetch; transcriptions: TranscriptionStore | null } | null
}

/** What the visual step did for one scan. Reported in the run summary and logs. */
export type VisualSummary = {
  /** Images selected for reading (after ranking and the per-page cap). */
  considered: number
  /** Read in this scan. */
  read: number
  /** Reused from the transcription cache, at no AI cost. */
  cached: number
  /** Could not be downloaded or decoded. */
  unavailable: number
  /** Downloaded but not read (request failed, budget exhausted, invalid or truncated output). */
  unread: number
  /** Candidate images beyond the per-page cap, not considered. */
  overflow: number
  budgetExhausted: boolean
  screenshot: "not_needed" | "read" | "no_text" | "failed" | "skipped"
  /** Some promotional imagery could not be read, so absent offers are not treated as withdrawn. */
  incomplete: boolean
}

export type SourceScanSummary = {
  /** Present when the page linked to promotion detail pages. */
  linkedPromotions?: LinkedPromotionSummary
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
  /** Visual offer extraction results; absent when the visual step is not wired in or the scrape failed. */
  visual?: VisualSummary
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
/** Default estimated spend per merchant scan (30p). Core extraction is held first; enrichment uses what remains. */
export const SCAN_ALLOWANCE_PENCE = 30

/** Enrichment starts only before this point in a merchant scan, leaving room for one maximum-length OpenAI call. */
export const ENRICHMENT_START_CUTOFF_MS = 150_000

/** One canonical form per page so the same detail page is never fetched twice (case, trailing slash, query, hash). */
export function canonicalLinkUrl(url: string): string {
  try {
    const parsed = new URL(url)
    parsed.hash = ""
    parsed.search = ""
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/+$/, "").toLowerCase()}`
  } catch {
    return url
  }
}

/**
 * Model input for one offer page. Promotion terms come first in the budget: the offer page keeps at least
 * MIN_MAIN_PAGE_SHARE, terms pages fill the rest, and only then does the offer page get any remaining space. A
 * terms page cut short here is marked truncated so its promotion is held back unless its expiry was still verified.
 */
export function prepareExtractionContent(
  mainMarkdown: string,
  termsPages: TermsPage[],
  budget: number,
  promotionPages: PromotionPage[] = [],
): string {
  const minMain = Math.min(mainMarkdown.length, Math.floor(budget * MIN_MAIN_PAGE_SHARE))
  let room = Math.max(0, budget - minMain)
  const blocks: string[] = []
  const linked = [
    ...promotionPages.map((page) => ({ page, label: "Linked promotion page" })),
    ...termsPages.map((page) => ({ page, label: "Linked terms page" })),
  ]
  for (const { page, label } of linked) {
    if (page.status !== "read" || !page.markdown) continue
    const context = page.context.slice(0, 200).replace(/"/g, "'")
    const block = `${label}: ${page.url}\nLinked from: "${page.linkText}" near "${context}"\n\n${page.markdown}`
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
  input: {
    runId: string
    leaseOwner: string
    source: ScanSource
    url: string
    unsettled: string[]
    index: number
    kind?: "terms" | "promotion"
    /** Set when the page was refused for budget rather than for availability. */
    onBudget?: () => void
    /** Reservation function that counts spend against the merchant scan allowance. */
    reserve?: ScanStore["reserve"]
  },
): Promise<string | null> {
  const { store, config } = deps
  const { runId, leaseOwner, source, url, unsettled, index } = input
  if (!config.firecrawlApiKey) return null
  const target = await checkTarget(url, source.allowed_host, deps.resolve)
  if (!target.ok) return null
  const key =
    input.kind === "promotion" ? `promotion:${index}` : `terms${index === 0 ? "" : `:${index}`}`
  const reserve = input.reserve ?? ((reserveInput: ReserveInput) => store.reserve(reserveInput))
  const reservation = await reserve({
    provider: "firecrawl",
    idempotencyKey: `scrape:${runId}:${source.id}:${key}`,
    scanRunId: runId,
    sourceId: source.id,
    estimatedCredits: FIRECRAWL_CREDITS_RESERVED_PER_SCRAPE,
    estimatedCostPence: firecrawlCostPence(config, FIRECRAWL_CREDITS_RESERVED_PER_SCRAPE),
  })
  if (!reservation.allowed || !reservation.usageId) {
    input.onBudget?.()
    return null
  }
  const usageId = reservation.usageId
  const auth = await store.authorize(usageId, leaseOwner)
  if (!auth.allowed) {
    await store.settle(usageId, { kind: "released" })
    input.onBudget?.()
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
  const { config } = deps
  const scanStartedAt = Date.now()
  // Spend counts each reservation until it settles, then its actual cost, so the 5-credit scrape reservation does not
  // count against the allowance once the page is known to have cost 1 credit. Unsettled usage keeps its estimate.
  const estimates = new Map<string, number>()
  let spentPence = 0
  const store: ScanStore = Object.assign(Object.create(deps.store) as ScanStore, {
    settle: (async (usageId, outcome) => {
      const estimate = estimates.get(usageId)
      if (estimate !== undefined) {
        estimates.delete(usageId)
        spentPence += (outcome.kind === "committed" ? outcome.costPence : 0) - estimate
      }
      return deps.store.settle(usageId, outcome)
    }) as ScanStore["settle"],
  })
  const trackedDeps: PipelineDeps = { ...deps, store }
  const { runId, leaseOwner, source } = input
  const unsettled: string[] = []
  const expected = { url: source.url, allowed_host: source.allowed_host, brand_id: source.brand_id, verified_at: source.verified_at }
  let imagePage: ImagePage | null = null
  let imageOffers: OfferForMatching[] | null = null
  let visualSummary: VisualSummary | undefined
  let linkedSummary: LinkedPromotionSummary | undefined
  let brandCache: BrandContext | null = null
  const getBrand = async () => (brandCache ??= await store.brandContext(source.brand_id))
  // Estimated spend of this merchant scan. Core work is never refused by the allowance; linked-page fetching and
  // enrichment only run while the allowance still covers them.
  const allowancePence = deps.limits.scanAllowancePence ?? SCAN_ALLOWANCE_PENCE
  const reserve: ScanStore["reserve"] = async (reserveInput) => {
    const result = await deps.store.reserve(reserveInput)
    if (result.allowed) {
      spentPence += reserveInput.estimatedCostPence
      if (result.usageId) estimates.set(result.usageId, reserveInput.estimatedCostPence)
    }
    return result
  }
  const withinAllowance = (pence: number) => spentPence + pence <= allowancePence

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
      ...(visualSummary ? { visual: visualSummary } : {}),
      ...(linkedSummary ? { linkedPromotions: linkedSummary } : {}),
    }
  }
  const fail = (errorCode: string, httpStatus: number | null = null, errorMessage: string | null = null) =>
    record({ scanStatus: "failed", httpStatus, errorCode, errorMessage, contentHash: null, evidenceExcerpt: null, extractionStatus: "skipped" })

  if (!config.firecrawlApiKey) return fail("provider_not_configured")

  const target = await checkTarget(source.url, source.allowed_host, deps.resolve)
  if (!target.ok) return fail(target.code)

  // ---- Firecrawl -------------------------------------------------------------------------------
  const scrapeReservation = await reserve({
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
        ? await scrapeLinkedPage(trackedDeps, { runId, leaseOwner, source, url: link.url, unsettled, index, reserve })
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

  // ---- Promotion detail pages (bounded) -------------------------------------------------------------
  // Only links from this listing page to individual promotions on the approved host are followed, one level deep,
  // up to MAX_LINKED_PROMOTION_PAGES under the same budget reservations and host checks. Offers expiring soon or
  // awaiting review go first. A page not read is recorded with its reason and never causes a withdrawal.
  // The listing page's own terms pages are the core extraction's terms, exactly as before linked pages existed.
  const coreTermsPages = [...termsPages]
  // Links are deduplicated by canonical URL before anything is fetched: against each other, the listing page and
  // the terms pages already handled.
  const seenLinks = new Set([canonicalLinkUrl(pageUrl), ...termsPages.map((page) => canonicalLinkUrl(page.url))])
  const promotionLinks = findPromotionLinks(scraped.markdown, pageUrl, source.allowed_host).filter((link) => {
    const key = canonicalLinkUrl(link.url)
    if (seenLinks.has(key)) return false
    seenLinks.add(key)
    return true
  })
  const promotionPages: PromotionPage[] = []
  const fetchPence = firecrawlCostPence(config, FIRECRAWL_CREDITS_RESERVED_PER_SCRAPE)
  const fullExtractionPence = openaiCostPence(
    config,
    deps.limits.maxInputTokensPerExtraction,
    deps.limits.maxOutputTokensPerExtraction,
  )
  // The core extraction's budget is held before any linked page is fetched, so enrichment can never use it up.
  let coreHold: string | null = null
  let linkedBlocked = false
  if (promotionLinks.length > 0 && config.openaiApiKey) {
    const hold = await reserve({
      provider: "openai",
      idempotencyKey: `extract:${runId}:${source.id}:core`,
      scanRunId: runId,
      sourceId: source.id,
      estimatedInputTokens: deps.limits.maxInputTokensPerExtraction,
      maxOutputTokens: deps.limits.maxOutputTokensPerExtraction,
      estimatedCostPence: fullExtractionPence,
    })
    if (hold.allowed && hold.usageId) coreHold = hold.usageId
    else linkedBlocked = true
  }
  if (promotionLinks.length > 0) {
    const brandInfo = await getBrand()
    const review = new Set(brandInfo.reviewOfferKeys ?? [])
    const ordered = prioritisePromotionLinks(
      promotionLinks,
      brandInfo.knownOffers.map((offer) => ({
        title: offer.title,
        endsOn: brandInfo.verifiedDates?.[offer.offerKey]?.endsOn ?? null,
        needsReview: review.has(offer.offerKey),
      })),
      new Date().toISOString().slice(0, 10),
    )
    let termsFetched = termsPages.filter((page) => page.status === "read").length
    for (const [index, link] of ordered.entries()) {
      // A page is fetched only while the allowance still covers it and the enrichment extraction that reads it.
      let overBudget = index < MAX_LINKED_PROMOTION_PAGES && (linkedBlocked || !withinAllowance(fetchPence + fullExtractionPence))
      const fetched =
        index < MAX_LINKED_PROMOTION_PAGES && !overBudget
          ? await scrapeLinkedPage(trackedDeps, {
              runId, leaseOwner, source, url: link.url, unsettled, index, kind: "promotion", reserve,
              onBudget: () => { overBudget = true },
            })
          : null
      // Once the provider budget refuses one page, the rest are not attempted.
      if (overBudget) linkedBlocked = true
      promotionPages.push({
        url: link.url,
        linkText: link.text,
        context: link.context,
        status: fetched ? "read" : "unavailable",
        markdown: fetched ? fetched.slice(0, LINKED_PAGE_MAX_CHARS) : null,
        truncated: Boolean(fetched && fetched.length > LINKED_PAGE_MAX_CHARS),
        reason: fetched ? "read" : index >= MAX_LINKED_PROMOTION_PAGES ? "over_limit" : overBudget ? "over_budget" : "unavailable",
      })
      // A detail page's own terms link is followed too, attributed to the promotion through the listing card text.
      if (!fetched) continue
      for (const termsLink of findTermsLinks(fetched, link.url, source.allowed_host)) {
        if (termsPages.length >= MAX_TERMS_LINKS) break
        const termsKey = canonicalLinkUrl(termsLink.url)
        if (seenLinks.has(termsKey)) continue
        seenLinks.add(termsKey)
        const terms =
          termsFetched < MAX_LINKED_TERMS_PAGES && !linkedBlocked && withinAllowance(fetchPence + fullExtractionPence)
            ? await scrapeLinkedPage(trackedDeps, { runId, leaseOwner, source, url: termsLink.url, unsettled, index: termsPages.length, reserve })
            : null
        if (terms) termsFetched += 1
        termsPages.push({
          url: termsLink.url,
          linkText: termsLink.text || link.text,
          context: `${link.text} ${link.context} | ${termsLink.context}`.slice(0, 1600),
          status: terms ? "read" : "unavailable",
          markdown: terms ? terms.slice(0, LINKED_PAGE_MAX_CHARS) : null,
          truncated: Boolean(terms && terms.length > LINKED_PAGE_MAX_CHARS),
        })
      }
    }
    linkedSummary = summariseLinkedPromotions(promotionPages)
  }
  // ---- Promotional images (reading only) ------------------------------------------------------------
  // Downloaded before change detection so new artwork is noticed even when the page text is unchanged. Downloads
  // cost no provider budget; only reading an image the cache does not already hold does.
  const visual = deps.visual ? await prepareVisualImages(deps, deps.visual, imagePage) : null

  // Change detection covers the promotion terms as well as the offer page, so a terms-only change (for example a
  // new expiry date) is extracted again. With no terms links the fingerprint is the offer page's, as before.
  // Promotional images are identified by content hash (unavailable ones by URL), so changed artwork with the same
  // URL is detected too. A page with no promotional images keeps exactly its previous fingerprint.
  const fingerprintParts = [
    normalised,
    ...termsPages.map((page) => `${page.url}\n${page.markdown ? normaliseContent(page.markdown) : "unavailable"}`),
    // Pages skipped for the limit or budget are fingerprinted as unavailable, so a later full read is a change.
    ...promotionPages.map((page) => `promotion:${page.url}\n${page.markdown ? normaliseContent(page.markdown) : "unavailable"}`),
  ]
  if (visual && visual.images.length > 0) {
    fingerprintParts.push(
      `images:\n${visual.images
        .map((image) => (image.sha256 ? `sha256:${image.sha256}` : `unavailable:${image.url}`))
        .sort()
        .join("\n")}`,
    )
  }
  const fingerprint = fingerprintParts.length === 1 ? contentFingerprint(normalised) : contentFingerprint(fingerprintParts.join("\n---\n"))
  // An image downloaded but not yet read (new artwork, or a reading lost to an earlier budget stop) always gets a
  // fresh attempt, even when the fingerprint matches.
  const unreadImages = visual?.images.some((image) => image.status === "unread") ?? false

  if (source.last_extraction_status === "succeeded" && source.last_extracted_content_hash === fingerprint && !unreadImages) {
    if (coreHold) await store.settle(coreHold, { kind: "released" })
    if (visual) visualSummary = summariseVisual(visual, false, "not_needed")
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

  const releaseCoreHold = async () => {
    if (!coreHold) return
    const held = coreHold
    coreHold = null
    await store.settle(held, { kind: "released" })
  }
  const changedButNotExtracted = async (errorCode: string, extractionStatus: "failed" | "skipped") => {
    await releaseCoreHold()
    return record({
      scanStatus: "changed",
      httpStatus: scraped.siteStatus,
      errorCode,
      errorMessage: null,
      contentHash: fingerprint,
      evidenceExcerpt: excerpt,
      extractionStatus,
    })
  }

  // ---- OpenAI ----------------------------------------------------------------------------------
  if (!config.openaiApiKey) {
    if (visual) visualSummary = summariseVisual(visual, false, "skipped")
    return changedButNotExtracted("provider_not_configured", "skipped")
  }
  const openaiKey = config.openaiApiKey

  const visionCall: VisionCall = async ({ images, user, estimatedInputTokens, idempotencyKey }) => {
    const maxOutputTokens = deps.limits.maxOutputTokensPerExtraction
    const reservation = await reserve({
      provider: "openai",
      idempotencyKey,
      scanRunId: runId,
      sourceId: source.id,
      estimatedInputTokens,
      maxOutputTokens,
      estimatedCostPence: openaiCostPence(config, estimatedInputTokens, maxOutputTokens),
    })
    if (!reservation.allowed || !reservation.usageId) return { kind: "denied" }
    const auth = await store.authorize(reservation.usageId, leaseOwner)
    if (!auth.allowed) {
      await store.settle(reservation.usageId, { kind: "released" })
      return { kind: "denied" }
    }
    const out = await deps.extract({
      apiKey: openaiKey,
      model: config.openaiModel,
      system: TRANSCRIPTION_SYSTEM_PROMPT,
      user,
      schema: TRANSCRIPTION_OUTPUT_SCHEMA,
      schemaName: "national_image_transcription",
      maxOutputTokens,
      images,
    })
    if (out.kind === "not_charged") {
      await store.settle(reservation.usageId, { kind: "committed", provider: "openai", costPence: 0, inputTokens: 0, outputTokens: 0 })
      return { kind: "failed" }
    }
    if (out.kind === "unknown") {
      unsettled.push(reservation.usageId)
      return { kind: "failed" }
    }
    await store.settle(reservation.usageId, {
      kind: "committed",
      provider: "openai",
      costPence: openaiCostPence(config, out.inputTokens, out.outputTokens),
      inputTokens: out.inputTokens,
      outputTokens: out.outputTokens,
    })
    if (out.refusal || out.truncated) return { kind: "failed" }
    return { kind: "ok", content: out.content }
  }

  // ---- Reading promotional images ----------------------------------------------------------------
  let budgetExhausted = false
  if (visual && visual.images.some((image) => image.status === "unread")) {
    const result = await transcribeImages(visual.images, {
      pageUrl,
      model: config.openaiModel,
      call: visionCall,
      keyPrefix: `vision:${runId}:${source.id}`,
    })
    budgetExhausted = result.budgetExhausted
    if (deps.visual?.transcriptions && result.newReadings.length > 0) {
      try {
        await deps.visual.transcriptions.save(
          result.newReadings.map((image) => ({
            key: transcriptionKey(image.sha256!, config.openaiModel),
            contentSha256: image.sha256!,
            model: config.openaiModel,
            readable: image.transcription!.readable,
            text: image.transcription!.text,
          })),
        )
      } catch (error) {
        console.warn("[national-automation] transcription_cache_save_failed", {
          source_id: source.id,
          message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
        })
      }
    }
  }
  const visualSources: VisualSource[] = (visual?.images ?? [])
    .filter((image) => image.status === "read" && image.transcription?.readable && image.transcription.text)
    .map((image) => ({ imageUrl: image.url, pageUrl, text: image.transcription!.text, kind: "image" as const }))
  // Any promotional image left unread means offers shown only in artwork may be missing from this extraction.
  const imagesIncomplete = Boolean(
    visual && (visual.overflow > 0 || budgetExhausted || visual.images.some((image) => image.status !== "read")),
  )

  // ---- Screenshot fallback ----------------------------------------------------------------------
  let screenshotState: VisualSummary["screenshot"] = "not_needed"
  const readScreenshot = async (): Promise<void> => {
    if (!deps.visual || !config.firecrawlApiKey || budgetExhausted) {
      screenshotState = "skipped"
      return
    }
    const shotReservation = await reserve({
      provider: "firecrawl",
      idempotencyKey: `scrape:${runId}:${source.id}:screenshot`,
      scanRunId: runId,
      sourceId: source.id,
      estimatedCredits: FIRECRAWL_CREDITS_RESERVED_PER_SCRAPE,
      estimatedCostPence: firecrawlCostPence(config, FIRECRAWL_CREDITS_RESERVED_PER_SCRAPE),
    })
    if (!shotReservation.allowed || !shotReservation.usageId) {
      budgetExhausted = true
      screenshotState = "skipped"
      return
    }
    const shotAuth = await store.authorize(shotReservation.usageId, leaseOwner)
    if (!shotAuth.allowed) {
      await store.settle(shotReservation.usageId, { kind: "released" })
      screenshotState = "skipped"
      return
    }
    const shot = await deps.scrape({ url: target.url, apiKey: config.firecrawlApiKey, screenshot: true })
    if (shot.kind === "not_charged") {
      await store.settle(shotReservation.usageId, { kind: "committed", provider: "firecrawl", costPence: 0, credits: 0 })
      screenshotState = "failed"
      return
    }
    if (shot.kind === "unknown") {
      unsettled.push(shotReservation.usageId)
      screenshotState = "failed"
      return
    }
    await store.settle(shotReservation.usageId, {
      kind: "committed",
      provider: "firecrawl",
      costPence: firecrawlCostPence(config, shot.credits),
      credits: shot.credits,
    })
    // The screenshot must be of the approved page; a redirect elsewhere is not the brand's page.
    if (shot.finalUrl) {
      const landed = await checkTarget(shot.finalUrl, source.allowed_host, deps.resolve)
      if (!landed.ok) {
        screenshotState = "failed"
        return
      }
    }
    const buffer = shot.screenshotUrl ? await downloadAnalysisImage(shot.screenshotUrl, { fetch: deps.visual.fetch, resolve: deps.resolve }) : null
    const sliced = buffer ? await sliceScreenshot(buffer) : null
    if (!sliced || sliced.slices.length === 0) {
      screenshotState = "failed"
      return
    }
    const slices: AnalysisImage[] = sliced.slices.map((slice, index) => ({
      url: `${pageUrl}#screenshot-${index + 1}`,
      method: "content",
      alt: null,
      status: "unread",
      sha256: null,
      dataUrl: slice.dataUrl,
      width: slice.width,
      height: slice.height,
      transcription: null,
      cached: false,
    }))
    const result = await transcribeImages(slices, {
      pageUrl,
      model: config.openaiModel,
      call: visionCall,
      keyPrefix: `vision:${runId}:${source.id}:screenshot`,
    })
    if (result.budgetExhausted) budgetExhausted = true
    if (slices.some((slice) => slice.status !== "read")) {
      screenshotState = "failed"
      return
    }
    const text = slices
      .map((slice) => slice.transcription?.text ?? "")
      .filter(Boolean)
      .join("\n")
    if (!text) {
      screenshotState = "no_text"
      return
    }
    visualSources.push({ imageUrl: `${pageUrl}#screenshot`, pageUrl, text, kind: "screenshot" })
    screenshotState = "read"
  }

  // Individual images that could not be read are covered by a screenshot of the whole page, before extraction.
  if (imagesIncomplete) await readScreenshot()

  const brand = await getBrand()
  const overhead = EXTRACTION_SYSTEM_PROMPT.length + buildExtractionUserMessage({ brandName: brand.brandName, pageUrl: target.url, content: "" }).length
  const maxOutputTokens = deps.limits.maxOutputTokensPerExtraction

  type Extraction =
    | { ok: true; parsed: Extract<ReturnType<typeof parseAndVerify>, { ok: true }>; mainContent: string; pageContent: string }
    | { ok: false; code: string; status: "failed" | "skipped" }

  // Image readings follow the page text as labelled sections, so their quotes can be verified like page text.
  // Core extraction reads the listing page and its own terms only (the Stage 1 content). Enrichment re-reads it with
  // the linked detail pages and can only add to or improve what the core found.
  type ExtractionScope = { terms: TermsPage[]; pages: PromotionPage[]; useCoreHold: boolean }
  const coreScope: ExtractionScope = { terms: coreTermsPages, pages: [], useCoreHold: true }
  const extractWith = async (
    sources: VisualSource[],
    attempt: string,
    scope: ExtractionScope = coreScope,
  ): Promise<Extraction> => {
    const termsPages = scope.terms
    const promotionPages = scope.pages
    const sections = [
      ...imageTextSections(
        sources.filter((item) => item.kind === "image").map((item) => ({ url: item.imageUrl, text: item.text })),
        pageUrl,
      ),
      ...imageTextSections(
        sources.filter((item) => item.kind === "screenshot").map((item) => ({ url: item.imageUrl, text: item.text })),
        pageUrl,
        "a screenshot of the page",
      ),
    ]
    const mainContent = sections.length > 0 ? [scraped.markdown, ...sections].join("\n\n---\n\n") : scraped.markdown
    const pageContent = prepareExtractionContent(
      mainContent,
      termsPages,
      contentBudgetChars(deps.limits.maxInputTokensPerExtraction, overhead),
      promotionPages,
    )
    const user = buildExtractionUserMessage({ brandName: brand.brandName, pageUrl: target.url, content: pageContent })
    const estimatedInputTokens = estimateTokens(EXTRACTION_SYSTEM_PROMPT) + estimateTokens(user)

    const held = scope.useCoreHold ? coreHold : null
    if (held) coreHold = null
    const aiReservation = held
      ? { allowed: true, result: "allowed" as ReserveResult, usageId: held }
      : await reserve({
          provider: "openai",
          idempotencyKey: `extract:${runId}:${source.id}:${fingerprint}${attempt}`,
          scanRunId: runId,
          sourceId: source.id,
          estimatedInputTokens,
          maxOutputTokens,
          estimatedCostPence: openaiCostPence(config, estimatedInputTokens, maxOutputTokens),
        })
    if (!aiReservation.allowed || !aiReservation.usageId) return { ok: false, code: aiReservation.result, status: "skipped" }
    const aiUsage = aiReservation.usageId

    const aiAuth = await store.authorize(aiUsage, leaseOwner)
    if (!aiAuth.allowed) {
      await store.settle(aiUsage, { kind: "released" })
      return { ok: false, code: aiAuth.result, status: "skipped" }
    }

    const extracted = await deps.extract({
      apiKey: openaiKey,
      model: config.openaiModel,
      system: EXTRACTION_SYSTEM_PROMPT,
      user,
      schema: OPENAI_OUTPUT_SCHEMA,
      maxOutputTokens,
    })
    if (extracted.kind === "not_charged") {
      await store.settle(aiUsage, { kind: "committed", provider: "openai", costPence: 0, inputTokens: 0, outputTokens: 0 })
      return { ok: false, code: extracted.code, status: "failed" }
    }
    if (extracted.kind === "unknown") {
      unsettled.push(aiUsage)
      return { ok: false, code: extracted.code, status: "failed" }
    }
    await store.settle(aiUsage, {
      kind: "committed",
      provider: "openai",
      costPence: openaiCostPence(config, extracted.inputTokens, extracted.outputTokens),
      inputTokens: extracted.inputTokens,
      outputTokens: extracted.outputTokens,
    })
    if (extracted.refusal) return { ok: false, code: "ai_refused", status: "failed" }
    if (extracted.truncated) return { ok: false, code: "ai_output_truncated", status: "failed" }

    const parsed = parseAndVerify(extracted.content, {
      brandId: source.brand_id,
      normalisedContent: sections.length > 0 ? normaliseContent(mainContent) : normalised,
      rawContent: mainContent,
      allowedHost: source.allowed_host,
      pageUrl,
      links,
      termsPages,
      promotionPages,
    })
    if (!parsed.ok) return { ok: false, code: parsed.code, status: "failed" }
    return { ok: true, parsed, mainContent, pageContent }
  }

  let extraction = await extractWith(visualSources, "")
  // No offers in the text or the images read: a screenshot may still show artwork the page markup hides.
  if (extraction.ok && extraction.parsed.candidates.length === 0 && visual && screenshotState === "not_needed") {
    await readScreenshot()
    // readScreenshot updates the state inside its closure, which TypeScript's narrowing cannot see.
    if ((screenshotState as VisualSummary["screenshot"]) === "read") {
      const retry = await extractWith(visualSources, ":screenshot")
      // A failed retry keeps the first, valid (empty) result rather than discarding it.
      if (retry.ok) extraction = retry
    }
  }
  if (visual) visualSummary = summariseVisual(visual, budgetExhausted, screenshotState)
  if (!extraction.ok) return changedButNotExtracted(extraction.code, extraction.status)
  const { parsed, mainContent, pageContent } = extraction

  // Enrichment runs only after the core result is safe, and its failure never removes a core offer.
  let enrichedCandidates: typeof parsed.candidates = []
  let enrichment: NonNullable<LinkedPromotionSummary["enrichment"]> = "not_needed"
  if (promotionPages.some((page) => page.status === "read")) {
    if (!withinAllowance(fullExtractionPence)) {
      enrichment = "over_budget"
    } else if (Date.now() - scanStartedAt > ENRICHMENT_START_CUTOFF_MS) {
      // A second full-length extraction would overrun the 300s function limit and lose the core result.
      enrichment = "over_time"
    } else {
      const enriched = await extractWith(visualSources, ":linked", { terms: termsPages, pages: promotionPages, useCoreHold: false })
      if (enriched.ok) {
        enrichment = "succeeded"
        enrichedCandidates = enriched.parsed.candidates
      } else {
        enrichment = enriched.status === "skipped" ? "over_budget" : "failed"
      }
    }
  }
  if (promotionPages.length > 0) linkedSummary = summariseLinkedPromotions(promotionPages, enrichment)
  const allCandidates = [...enrichedCandidates, ...parsed.candidates]

  const textOnly = [
    scraped.markdown,
    ...promotionPages.map((page) => page.markdown ?? ""),
    ...termsPages.map((page) => page.markdown ?? ""),
  ].join("\n")
  // A promotion detail page skipped, unavailable, over budget or cut short means an offer described only there may
  // be absent from this extraction, so the check is incomplete and nothing is withdrawn.
  const promotionPagesComplete = !(linkedSummary?.incomplete ?? false)
  // Enrichment versions come first so a detail-page reading wins over the listing-page one for the same offer.
  const candidates = dedupeCandidates(reconcileOfferKeys(allCandidates, brand.knownOffers))
    .slice(0, 25)
    .map((candidate) => withPreviousDates(candidate, brand.verifiedDates?.[candidate.offerKey]))
    .map((candidate) => {
      const origin = visualSourceFor(candidate.evidence, visualSources, textOnly)
      const evidence = origin
        ? {
            ...candidate.evidence,
            source_image_url: origin.imageUrl,
            source_page_url: origin.pageUrl,
            source_image_text: origin.text.slice(0, 1000),
            source_kind: origin.kind,
          }
        : candidate.evidence
      return {
        offer_key: candidate.offerKey,
        content_hash: candidate.contentHash,
        matched_offer_id: matchManualOffer(candidate.extracted.title, brand.manualOffers),
        extracted: candidate.extracted,
        evidence,
      }
    })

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
      // The main page leads the extraction content, so it was read in full only if the content starts with all of
      // it. Unread promotional imagery also makes the check incomplete, so an offer shown only in artwork that could
      // not be read is never treated as withdrawn.
      complete:
        pageContent.startsWith(mainContent) &&
        candidates.length <= 25 &&
        allCandidates.length <= 50 &&
        !(visualSummary?.incomplete ?? false) &&
        promotionPagesComplete,
      offerKeys: candidates.map((candidate) => candidate.offer_key),
    },
  )
}

/** Downloads, hashes and prepares the page's promotional images, and applies cached readings. */
async function prepareVisualImages(
  deps: PipelineDeps,
  visual: NonNullable<PipelineDeps["visual"]>,
  page: ImagePage,
): Promise<{ images: AnalysisImage[]; overflow: number }> {
  const selected = selectAnalysisImages(page)
  const images: AnalysisImage[] = []
  const seen = new Set<string>()
  const queue = [...selected.images]
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const base = { url: next.url, method: next.method, alt: next.alt, transcription: null, cached: false }
      const buffer = await downloadAnalysisImage(next.url, { fetch: visual.fetch, resolve: deps.resolve })
      const prepared = buffer ? await prepareAnalysisImage(buffer) : null
      if (!buffer || !prepared) {
        // An image too small to carry text is not promotional artwork; anything else that fails is unavailable.
        if (buffer && (await tooSmallToRead(buffer))) continue
        images.push({ ...base, status: "unavailable", sha256: null, dataUrl: null, width: 0, height: 0 })
        continue
      }
      const sha256 = sha256Buffer(buffer)
      if (seen.has(sha256)) continue
      seen.add(sha256)
      images.push({ ...base, status: "unread", sha256, dataUrl: prepared.dataUrl, width: prepared.width, height: prepared.height })
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker))

  if (visual.transcriptions) {
    const model = deps.config.openaiModel
    try {
      const cached = await visual.transcriptions.load(images.filter((image) => image.sha256).map((image) => transcriptionKey(image.sha256!, model)))
      for (const image of images) {
        const hit = image.sha256 ? cached.get(transcriptionKey(image.sha256, model)) : undefined
        if (!hit) continue
        image.status = "read"
        image.transcription = hit
        image.cached = true
        image.dataUrl = null
      }
    } catch (error) {
      console.warn("[national-automation] transcription_cache_load_failed", {
        message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      })
    }
  }
  // Stable order (selection rank) regardless of download timing.
  const rank = new Map(selected.images.map((image, index) => [image.url, index]))
  images.sort((a, b) => (rank.get(a.url) ?? 0) - (rank.get(b.url) ?? 0))
  return { images, overflow: selected.overflow }
}

async function tooSmallToRead(buffer: Buffer): Promise<boolean> {
  try {
    const meta = await sharp(buffer).metadata()
    return Boolean(meta.width && meta.height && (meta.width < ANALYSIS_MIN_EDGE || meta.height < ANALYSIS_MIN_EDGE))
  } catch {
    return false
  }
}

function summariseVisual(
  visual: { images: AnalysisImage[]; overflow: number },
  budgetExhausted: boolean,
  screenshot: VisualSummary["screenshot"],
): VisualSummary {
  const count = (fn: (image: AnalysisImage) => boolean) => visual.images.filter(fn).length
  const unavailable = count((image) => image.status === "unavailable")
  const unread = count((image) => image.status === "unread")
  return {
    considered: visual.images.length,
    read: count((image) => image.status === "read" && !image.cached),
    cached: count((image) => image.status === "read" && image.cached),
    unavailable,
    unread,
    overflow: visual.overflow,
    budgetExhausted,
    screenshot,
    incomplete: unavailable > 0 || unread > 0 || visual.overflow > 0 || budgetExhausted,
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === null || a === undefined || b === null || b === undefined || String(a).toLowerCase() === String(b).toLowerCase()
}

/**
 * One candidate per promotion when the same offer was read from both the page text and an image. Exact offer-key
 * matches always merge; near-identical titles merge only when no stated deal value (label, percentage, price)
 * conflicts. The candidate with fewer missing fields is kept.
 */
export function dedupeCandidates(candidates: VerifiedCandidate[]): VerifiedCandidate[] {
  const kept: VerifiedCandidate[] = []
  for (const candidate of candidates) {
    const words = identityTokens(candidate.extracted.title)
    const index = kept.findIndex((other) => {
      if (other.offerKey === candidate.offerKey) return true
      const a = other.extracted
      const b = candidate.extracted
      return (
        jaccard(identityTokens(a.title), words) >= 0.8 &&
        sameValue(a.deal_label, b.deal_label) &&
        sameValue(a.discount_percent, b.discount_percent) &&
        sameValue(a.promotional_price, b.promotional_price)
      )
    })
    if (index === -1) kept.push(candidate)
    else if (candidate.extracted.missing_fields.length < kept[index].extracted.missing_fields.length) kept[index] = candidate
  }
  return kept
}
