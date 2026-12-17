import { randomUUID } from "node:crypto"
import type { SupabaseClient } from "@supabase/supabase-js"
import { firecrawlScrape } from "./firecrawl"
import { openaiExtract } from "./openai"
import { defaultResolver } from "./target-safety"
import { providerConfig } from "./provider-config"
import { supabaseTranscriptionStore } from "./visual-extraction"
import {
  authorizeApiDispatch,
  automationMasterSwitchOn,
  leaseDueSources,
  reserveApiBudget,
  settleApiUsage,
  startScanRun,
} from "./jobs"
import { SETTINGS_ID } from "./settings"
import { refreshAutomaticMainImage } from "@/lib/national/merchant-main-image"
import { supabaseImageSyncStore, syncOfficialImages, type ImagePage, type ImageSyncStore } from "./image-sync"
import type { OfferForMatching } from "./official-images"
import {
  scanSource,
  type PipelineDeps,
  type ReprocessTarget,
  type ScanSource,
  type ScanStore,
  type LifecycleCheck,
  type SourceScanSummary,
  type VerifiedDates,
  type VisualSummary,
  type LinkedPromotionSummary,
} from "./scan-pipeline"
import { emptyRenewal, isNotInstalled, renewFromPendingCandidates, type RenewalSummary } from "@/lib/national/merchant-management"
import { datesOptional, londonDate } from "./date-readiness"
import {
  autoPublishPending,
  emptySummary,
  supabaseAutoPublishDeps,
  type AutoPublishDeps,
  type AutoPublishSummary,
  type AutomationBrand,
  type AutomationSource,
} from "./auto-publish"

const LEASE_SECONDS = 300
/** A manual run is processed inside one request, so keep it small. */
export const MANUAL_RUN_SOURCE_LIMIT = 5

function firstRow<T>(data: unknown, fn: string): T {
  const row = (Array.isArray(data) ? data[0] : data) as T | null | undefined
  if (row == null) throw new Error(`${fn} returned no result`)
  return row
}

/** Production store: every write goes through the service-role database functions, which enforce the rules. */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const isoDay = (value: unknown) => (typeof value === "string" && ISO_DAY.test(value) ? value : null)

/**
 * Dates previously verified for each automation offer key. The expiry of a published automation offer wins; otherwise
 * the newest approved candidate's verified dates are used. A published offer's `starts_at` is never used because it
 * may be the internal availability timestamp rather than a stated promotion start.
 */
export function previouslyVerifiedDates(
  offers: { origin: string; offer_key: string | null; ends_at: string | null; last_verified_at: string | null }[],
  candidates: { offer_key: string; extracted: { starts_on?: unknown; ends_on?: unknown }; review_status: string; created_at: string }[],
): Record<string, VerifiedDates> {
  const dates: Record<string, VerifiedDates> = {}
  for (const row of candidates) {
    if (row.review_status !== "approved" || dates[row.offer_key]) continue
    const startsOn = isoDay(row.extracted?.starts_on)
    const endsOn = isoDay(row.extracted?.ends_on)
    if (startsOn || endsOn) dates[row.offer_key] = { startsOn, endsOn, verifiedAt: row.created_at }
  }
  for (const row of offers) {
    if (row.origin !== "automation" || !row.offer_key || !row.ends_at) continue
    const endsOn = londonDate(row.ends_at)
    if (!endsOn) continue
    dates[row.offer_key] = {
      startsOn: dates[row.offer_key]?.startsOn ?? null,
      endsOn,
      verifiedAt: row.last_verified_at ?? dates[row.offer_key]?.verifiedAt ?? null,
    }
  }
  return dates
}

export function databaseStore(db: SupabaseClient): ScanStore {
  return {
    reserve: (input) => reserveApiBudget(db, input),
    authorize: (usageId, leaseOwner) => authorizeApiDispatch(db, usageId, leaseOwner),
    settle: (usageId, outcome) => settleApiUsage(db, usageId, outcome),
    async brandContext(brandId) {
      const [brand, offers, candidates] = await Promise.all([
        db.from("national_brands").select("name").eq("id", brandId).maybeSingle<{ name: string }>(),
        db.from("national_offers").select("id, title, origin, offer_key, ends_at, last_verified_at").eq("brand_id", brandId).limit(500),
        db
          .from("national_offer_candidates")
          .select("offer_key, extracted, review_status, created_at")
          .eq("brand_id", brandId)
          .in("review_status", ["pending", "approved"])
          .order("created_at", { ascending: false })
          .limit(500),
      ])
      for (const res of [brand, offers, candidates]) if (res.error) throw new Error(`brand context failed: ${res.error.message}`)
      const offerRows = (offers.data ?? []) as {
        id: string
        title: string | null
        origin: string
        offer_key: string | null
        ends_at: string | null
        last_verified_at: string | null
      }[]
      const candidateRows = (candidates.data ?? []) as {
        offer_key: string
        extracted: { title?: unknown; starts_on?: unknown; ends_on?: unknown }
        review_status: string
        created_at: string
      }[]
      const known = new Map<string, string>()
      for (const row of offerRows) if (row.origin === "automation" && row.offer_key && row.title) known.set(row.offer_key, row.title)
      for (const row of candidateRows) {
        if (!known.has(row.offer_key) && typeof row.extracted?.title === "string") known.set(row.offer_key, row.extracted.title)
      }
      return {
        brandName: brand.data?.name ?? "Unknown brand",
        manualOffers: offerRows.filter((row) => row.origin === "manual").map((row) => ({ id: row.id, title: row.title })),
        knownOffers: [...known].map(([offerKey, title]) => ({ offerKey, title })),
        verifiedDates: previouslyVerifiedDates(offerRows, candidateRows),
        reviewOfferKeys: candidateRows.filter((row) => row.review_status === "pending").map((row) => row.offer_key),
      }
    },
    async recordExtraction(input) {
      const { data, error } = await db.rpc("national_record_source_extraction", {
        p_run_id: input.runId,
        p_lease_owner: input.leaseOwner,
        p_source_id: input.sourceId,
        p_expected: input.expected,
        p_scan_status: input.scanStatus,
        p_http_status: input.httpStatus,
        p_error_code: input.errorCode,
        p_error_message: input.errorMessage,
        p_content_hash: input.contentHash,
        p_evidence_excerpt: input.evidenceExcerpt,
        p_extraction_status: input.extractionStatus,
        p_candidates: input.candidates,
      })
      if (error) throw new Error(`national_record_source_extraction failed: ${error.message}`)
      const row = firstRow<{
        result: string
        source_scan_id: string | null
        candidates_new: number | null
        candidates_changed: number | null
        candidates_duplicate: number | null
      }>(data, "national_record_source_extraction")
      return {
        result: row.result,
        sourceScanId: row.source_scan_id,
        candidatesNew: row.candidates_new ?? 0,
        candidatesChanged: row.candidates_changed ?? 0,
        candidatesDuplicate: row.candidates_duplicate ?? 0,
      }
    },
  }
}

const SOURCE_SCAN_COLUMNS = "id, brand_id, url, allowed_host, verified_at, last_extracted_content_hash, last_extraction_status"

export type ManualScanResult =
  | { status: "disabled" | "already_running" | "not_configured" | "source_not_eligible" | "source_busy" | "nothing_due"; runId: string | null }
  | {
      status: "completed" | "lease_lost"
      runId: string
      sources: SourceScanSummary[]
      automation?: AutoPublishSummary
  expired?: number
  /** Offers paused after two consecutive complete checks did not find them. */
  withdrawn?: number
  /** Offers paused because they could not be verified for 72 hours. */
  /** Live offers whose verification went stale this run: flagged for review and rescanned, not hidden. */
  verificationFlagged?: number
  stoppedForTime?: boolean
      autoPublicationEnabled?: boolean
      /** Live offers renewed from fresh evidence, and renewals sent for manual review. */
      renewal?: RenewalSummary
    }

/** Stores what the image-reading step did, so the scan history shows it. Never fails the scan. */
async function saveVisualSummary(
  db: SupabaseClient,
  sourceScanId: string,
  visual: Partial<VisualSummary> & { linkedPromotions?: LinkedPromotionSummary },
) {
  const { error } = await db.from("national_source_scans").update({ visual_summary: visual }).eq("id", sourceScanId)
  if (error && !isNotInstalled(error)) {
    console.error("[national-automation] visual_summary_save_failed", { source_scan_id: sourceScanId, code: error.code })
  }
}

export type ScanOverrides = Partial<Omit<PipelineDeps, "store" | "limits" | "config">> & {
  autoPublish?: AutoPublishDeps
  images?: ImageSyncStore
  now?: () => Date
}

type RunSettings = {
  max_input_tokens_per_extraction: number
  max_output_tokens_per_extraction: number
  auto_publication_enabled: boolean
  auto_expiry_enabled: boolean
  scheduled_scanning_enabled: boolean
}

function addSummary(total: AutoPublishSummary, part: AutoPublishSummary) {
  for (const key of Object.keys(total) as (keyof AutoPublishSummary)[]) total[key] += part[key]
}

/**
 * Publishes the source's pending candidates when automatic publication is on. Also retries candidates left
 * pending by an earlier scan, so an unchanged page still completes work that failed part-way before.
 */
async function autoPublishSource(
  db: SupabaseClient,
  deps: AutoPublishDeps,
  ctx: { runId: string; leaseOwner: string; source: ScanSource; now: Date; lifecycleMonitoring: boolean },
): Promise<AutoPublishSummary> {
  const [brand, source] = await Promise.all([
    db.from("national_brands").select("id, name, status, logo_url").eq("id", ctx.source.brand_id).maybeSingle<AutomationBrand>(),
    db
      .from("national_offer_sources")
      .select("id, brand_id, allowed_host, image_reuse_authorised")
      .eq("id", ctx.source.id)
      .maybeSingle<AutomationSource>(),
  ])
  if (brand.error || source.error || !brand.data || !source.data) {
    throw new Error(`automation context failed: ${(brand.error ?? source.error)?.message ?? "missing row"}`)
  }
  const summary = await autoPublishPending(deps, {
    runId: ctx.runId,
    leaseOwner: ctx.leaseOwner,
    source: source.data,
    brand: brand.data,
    pageUrl: ctx.source.url,
    markdown: null,
    publish: true,
    now: ctx.now,
    lifecycleMonitoring: ctx.lifecycleMonitoring,
  })
  // The merchant main image follows the newest authorised imagery on a live offer. A failure here never affects
  // publication; the next scan tries again. Manually uploaded images are never touched.
  await refreshAutomaticMainImage(db, brand.data.id, ctx.now.getTime()).catch((error) => {
    console.error("[national-automation] main_image_refresh_failed", {
      brand_id: brand.data?.id,
      message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    })
  })
  return summary
}

/**
 * Records one complete fresh extraction for lifecycle monitoring, while the run and source leases are still held.
 * Failed scrapes, failed or incomplete extractions and unchanged pages are never recorded and never count toward a
 * withdrawal. The database ignores a second check of the same source in the same run.
 */
async function recordLifecycleCheck(
  db: SupabaseClient,
  ctx: { runId: string; leaseOwner: string; sourceId: string; check: LifecycleCheck },
): Promise<number> {
  const { data, error } = await db.rpc("national_automation_record_check", {
    p_run_id: ctx.runId,
    p_lease_owner: ctx.leaseOwner,
    p_source_id: ctx.sourceId,
    p_mode: ctx.check.mode,
    p_complete: ctx.check.complete,
    p_offer_keys: ctx.check.offerKeys,
  })
  if (error) throw new Error(`national_automation_record_check failed: ${error.message}`)
  return Array.isArray(data) ? data.filter((row: { action?: string }) => row.action === "paused_withdrawn").length : 0
}

/**
 * Runs a manual scan inside the current request: one specific source, or up to MANUAL_RUN_SOURCE_LIMIT due sources.
 * The run is always finished, including after an unexpected error, so the lease is never left dangling.
 */
export async function runManualScan(
  db: SupabaseClient,
  adminId: string,
  options: { sourceId?: string; refresh?: boolean } = {},
  overrides: ScanOverrides = {},
): Promise<ManualScanResult> {
  return runScan(
    db,
    { trigger: "manual", requestedBy: adminId, sourceId: options.sourceId, limit: MANUAL_RUN_SOURCE_LIMIT, refresh: options.refresh },
    overrides,
  )
}

/**
 * Re-reads and re-extracts one source for a single candidate, under the normal manual-run lease, budget and
 * dispatch checks. Automatic publication never runs here; the caller only revalidates the candidate.
 */
export async function runReprocessScan(
  db: SupabaseClient,
  adminId: string,
  options: { sourceId: string; reprocess: ReprocessTarget },
  overrides: ScanOverrides = {},
): Promise<ManualScanResult> {
  return runScan(
    db,
    { trigger: "manual", requestedBy: adminId, sourceId: options.sourceId, limit: 1, refresh: true, reprocess: options.reprocess },
    overrides,
  )
}

/** Scheduled runs process up to the configured source limit, stopping before the function time limit. */
export async function runScheduledScan(
  db: SupabaseClient,
  options: { limit: number; deadline: number },
  overrides: ScanOverrides = {},
): Promise<ManualScanResult> {
  return runScan(db, { trigger: "scheduled", requestedBy: null, limit: options.limit, deadline: options.deadline }, overrides)
}

async function runScan(
  db: SupabaseClient,
  options: {
    trigger: "manual" | "scheduled"
    requestedBy: string | null
    sourceId?: string
    limit: number
    deadline?: number
    /** Re-extracts even when the page fingerprint matches the last successful extraction. */
    refresh?: boolean
    /** Reprocessing one candidate: implies refresh and disables automatic publication for this run. */
    reprocess?: ReprocessTarget
  },
  overrides: ScanOverrides,
): Promise<ManualScanResult> {
  if (!automationMasterSwitchOn()) return { status: "disabled", runId: null }
  const leaseOwner = `${options.trigger}:${randomUUID()}`
  const started = await startScanRun(db, options.trigger, options.requestedBy, leaseOwner)
  if (started.result !== "started" || !started.runId) {
    return { status: started.result === "already_running" ? "already_running" : started.result === "not_configured" ? "not_configured" : "disabled", runId: null }
  }
  const runId = started.runId
  let finalStatus: "completed" | "failed" = "failed"
  let finalError: string | null = "unexpected_error"
  try {
    let sourceIds: string[]
    if (options.sourceId) {
      const { data, error } = await db.rpc("national_lease_source", {
        p_run_id: runId,
        p_lease_owner: leaseOwner,
        p_source_id: options.sourceId,
        p_lease_seconds: LEASE_SECONDS,
      })
      if (error) throw new Error(`national_lease_source failed: ${error.message}`)
      const leased = firstRow<string>(data, "national_lease_source")
      if (leased !== "leased") {
        finalStatus = "completed"
        finalError = leased
        return {
          status: leased === "source_not_eligible" ? "source_not_eligible" : leased === "source_busy_or_missing" ? "source_busy" : "disabled",
          runId,
        }
      }
      sourceIds = [options.sourceId]
    } else {
      sourceIds = await leaseDueSources(db, runId, leaseOwner, options.limit)
      if (sourceIds.length === 0) {
        finalStatus = "completed"
        finalError = null
        return { status: "nothing_due", runId }
      }
    }

    const [settings, sources] = await Promise.all([
      db
        .from("national_automation_settings")
        .select(
          "max_input_tokens_per_extraction, max_output_tokens_per_extraction, auto_publication_enabled, auto_expiry_enabled, scheduled_scanning_enabled",
        )
        .eq("id", SETTINGS_ID)
        .maybeSingle<RunSettings>(),
      db.from("national_offer_sources").select(SOURCE_SCAN_COLUMNS).in("id", sourceIds),
    ])
    if (settings.error || !settings.data) throw new Error("settings unavailable")
    if (sources.error) throw new Error(`sources unavailable: ${sources.error.message}`)

    const deps: PipelineDeps = {
      store: databaseStore(db),
      scrape: overrides.scrape ?? firecrawlScrape,
      extract: overrides.extract ?? openaiExtract,
      resolve: overrides.resolve ?? defaultResolver,
      config: providerConfig(),
      limits: {
        maxInputTokensPerExtraction: settings.data.max_input_tokens_per_extraction,
        maxOutputTokensPerExtraction: settings.data.max_output_tokens_per_extraction,
      },
      visual:
        overrides.visual !== undefined
          ? overrides.visual
          : { fetch, transcriptions: supabaseTranscriptionStore(db) },
    }
    const now = overrides.now ?? (() => new Date())
    const autoDeps = settings.data.auto_publication_enabled && !options.reprocess
      ? (overrides.autoPublish ?? supabaseAutoPublishDeps(db, { fetch, resolve: deps.resolve }))
      : null
    const lifecycleMonitoring = settings.data.auto_expiry_enabled
    // Missing dates stop blocking publication only while monitoring is both on and scheduled.
    const lifecycleOperational = datesOptional(settings.data)
    // An unchanged fingerprint is not a verification, so sources with live automation offers are always
    // extracted afresh while monitoring is on. That gives every live offer a genuine check each scan.
    const monitoredSourceIds = new Set<string>()
    if (lifecycleMonitoring && !options.reprocess) {
      const { data, error } = await db
        .from("national_offers")
        .select("source_id")
        .in("source_id", sourceIds)
        .eq("origin", "automation")
        .eq("publication_status", "published")
      if (error) throw new Error(`live offers unavailable: ${error.message}`)
      for (const row of (data ?? []) as { source_id: string | null }[]) if (row.source_id) monitoredSourceIds.add(row.source_id)
    }
    const imageStore = overrides.images ?? supabaseImageSyncStore(db, { fetch, resolve: deps.resolve })
    const automation = emptySummary()
    const renewal = emptyRenewal()
    const summaries: SourceScanSummary[] = []
    let stoppedForTime = false
    let withdrawn = 0
    for (const source of (sources.data ?? []) as ScanSource[]) {
      // Sources not reached keep their due time; their leases lapse and the next run picks them up.
      if (options.deadline && Date.now() > options.deadline) {
        stoppedForTime = true
        break
      }
      const forceFresh = options.refresh || options.reprocess || monitoredSourceIds.has(source.id)
      const target = forceFresh ? { ...source, last_extracted_content_hash: null } : source
      // Reprocessing re-reads for one candidate only and is not a lifecycle check.
      const onCheck =
        lifecycleMonitoring && !options.reprocess
          ? (check: LifecycleCheck) => recordLifecycleCheck(db, { runId, leaseOwner, sourceId: source.id, check })
          : undefined
      const onImages = (page: ImagePage, offers: OfferForMatching[] | null) =>
        syncOfficialImages(imageStore, { sourceId: source.id, page, offers })
      const summary = await scanSource(deps, {
        runId,
        leaseOwner,
        source: target,
        reprocess: options.reprocess,
        onCheck,
        onImages,
      })
      summaries.push(summary)
      if (summary.visual) {
        console.info("[national-automation] visual_extraction", { run_id: runId, source_id: source.id, ...summary.visual })
      }
      if (summary.linkedPromotions) {
        console.info("[national-automation] linked_promotions", {
          run_id: runId,
          source_id: source.id,
          discovered: summary.linkedPromotions.discovered,
          scanned: summary.linkedPromotions.scanned,
        })
      }
      if (summary.sourceScanId && (summary.visual || summary.linkedPromotions)) {
        await saveVisualSummary(db, summary.sourceScanId, {
          ...(summary.visual ?? {}),
          ...(summary.linkedPromotions ? { linkedPromotions: summary.linkedPromotions } : {}),
        })
      }
      if (summary.imageSync) {
        const { outcomes: _outcomes, ...imageSync } = summary.imageSync
        console.info("[national-automation] official_image_sync", { run_id: runId, source_id: source.id, ...imageSync })
      }
      withdrawn += summary.withdrawn ?? 0
      if (summary.outcome === "lease_lost") {
        finalError = "lease_lost"
        return { status: "lease_lost", runId, sources: summaries, automation }
      }
      // Renewal runs before automatic publication so an unchanged promotion extends the live offer in place.
      if (renewal.installed && !options.reprocess && summary.outcome === "recorded" && summary.scanStatus !== "failed") {
        try {
          const part = await renewFromPendingCandidates(db, source.id)
          if (!part.installed) renewal.installed = false
          renewal.checked += part.checked
          renewal.renewed += part.renewed
          renewal.needsReview += part.needsReview
          renewal.failed += part.failed
        } catch (error) {
          renewal.failed += 1
          console.error("[national-automation] renewal_source_failed", {
            source_id: source.id,
            message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
          })
        }
      }
      if (autoDeps && summary.outcome === "recorded" && summary.scanStatus !== "failed") {
        try {
          addSummary(
            automation,
            await autoPublishSource(db, autoDeps, {
              runId,
              leaseOwner,
              source,
              now: now(),
              lifecycleMonitoring: lifecycleOperational,
            }),
          )
        } catch (error) {
          automation.failed += 1
          console.error("[national-automation] auto_publish_source_failed", {
            source_id: source.id,
            message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
          })
        }
      }
    }

    let expired = 0
    let verificationFlagged = 0
    // Store-wide sweeps run only on scheduled runs, so scanning one merchant never changes another merchant's offers.
    // A stale verification only opens a review task and brings the rescan forward; it never hides an offer.
    if (lifecycleMonitoring && options.trigger === "scheduled") {
      const { data, error } = await db.rpc("national_automation_expire_offers", { p_limit: 200 })
      if (error) console.error("[national-automation] expiry_failed", { code: error.code, message: error.message })
      else expired = Array.isArray(data) ? data.length : 0
      const stale = await db.rpc("national_automation_flag_unverified", { p_limit: 200 })
      if (stale.error) {
        console.error("[national-automation] unverified_sweep_failed", { code: stale.error.code, message: stale.error.message })
      } else verificationFlagged = Array.isArray(stale.data) ? stale.data.length : 0
    }

    finalStatus = "completed"
    finalError = summaries.some((s) => s.scanStatus === "failed") ? "some_sources_failed" : stoppedForTime ? "stopped_for_time" : null
    return {
      status: "completed",
      runId,
      sources: summaries,
      automation,
      expired,
      withdrawn,
      verificationFlagged,
      stoppedForTime,
      autoPublicationEnabled: Boolean(autoDeps),
      renewal,
    }
  } finally {
    const { error } = await db.rpc("national_finish_scan_run", {
      p_run_id: runId,
      p_lease_owner: leaseOwner,
      p_status: finalStatus,
      p_error_code: finalError,
    })
    if (error) console.error("national_finish_scan_run failed", error.message)
  }
}
