import { randomUUID } from "node:crypto"
import type { SupabaseClient } from "@supabase/supabase-js"
import { firecrawlScrape } from "./firecrawl"
import { openaiExtract } from "./openai"
import { defaultResolver } from "./target-safety"
import { providerConfig } from "./provider-config"
import {
  authorizeApiDispatch,
  automationMasterSwitchOn,
  leaseDueSources,
  reserveApiBudget,
  settleApiUsage,
  startScanRun,
} from "./jobs"
import { SETTINGS_ID } from "./settings"
import { scanSource, type PipelineDeps, type ScanSource, type ScanStore, type SourceScanSummary } from "./scan-pipeline"

const LEASE_SECONDS = 300
/** A manual run is processed inside one request, so keep it small. */
export const MANUAL_RUN_SOURCE_LIMIT = 5

function firstRow<T>(data: unknown, fn: string): T {
  const row = (Array.isArray(data) ? data[0] : data) as T | null | undefined
  if (row == null) throw new Error(`${fn} returned no result`)
  return row
}

/** Production store: every write goes through the service-role database functions, which enforce the rules. */
export function databaseStore(db: SupabaseClient): ScanStore {
  return {
    reserve: (input) => reserveApiBudget(db, input),
    authorize: (usageId, leaseOwner) => authorizeApiDispatch(db, usageId, leaseOwner),
    settle: (usageId, outcome) => settleApiUsage(db, usageId, outcome),
    async brandContext(brandId) {
      const [brand, offers, candidates] = await Promise.all([
        db.from("national_brands").select("name").eq("id", brandId).maybeSingle<{ name: string }>(),
        db.from("national_offers").select("id, title, origin, offer_key").eq("brand_id", brandId).limit(500),
        db
          .from("national_offer_candidates")
          .select("offer_key, extracted")
          .eq("brand_id", brandId)
          .in("review_status", ["pending", "approved"])
          .order("created_at", { ascending: false })
          .limit(500),
      ])
      for (const res of [brand, offers, candidates]) if (res.error) throw new Error(`brand context failed: ${res.error.message}`)
      const offerRows = (offers.data ?? []) as { id: string; title: string | null; origin: string; offer_key: string | null }[]
      const known = new Map<string, string>()
      for (const row of offerRows) if (row.origin === "automation" && row.offer_key && row.title) known.set(row.offer_key, row.title)
      for (const row of (candidates.data ?? []) as { offer_key: string; extracted: { title?: unknown } }[]) {
        if (!known.has(row.offer_key) && typeof row.extracted?.title === "string") known.set(row.offer_key, row.extracted.title)
      }
      return {
        brandName: brand.data?.name ?? "Unknown brand",
        manualOffers: offerRows.filter((row) => row.origin === "manual").map((row) => ({ id: row.id, title: row.title })),
        knownOffers: [...known].map(([offerKey, title]) => ({ offerKey, title })),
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
  | { status: "completed" | "lease_lost"; runId: string; sources: SourceScanSummary[] }

/**
 * Runs a manual scan inside the current request: one specific source, or up to MANUAL_RUN_SOURCE_LIMIT due sources.
 * The run is always finished, including after an unexpected error, so the lease is never left dangling.
 */
export async function runManualScan(
  db: SupabaseClient,
  adminId: string,
  options: { sourceId?: string } = {},
  overrides: Partial<Omit<PipelineDeps, "store" | "limits" | "config">> = {},
): Promise<ManualScanResult> {
  if (!automationMasterSwitchOn()) return { status: "disabled", runId: null }
  const leaseOwner = `manual:${randomUUID()}`
  const started = await startScanRun(db, "manual", adminId, leaseOwner)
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
      sourceIds = await leaseDueSources(db, runId, leaseOwner, MANUAL_RUN_SOURCE_LIMIT)
      if (sourceIds.length === 0) {
        finalStatus = "completed"
        finalError = null
        return { status: "nothing_due", runId }
      }
    }

    const [settings, sources] = await Promise.all([
      db
        .from("national_automation_settings")
        .select("max_input_tokens_per_extraction, max_output_tokens_per_extraction")
        .eq("id", SETTINGS_ID)
        .maybeSingle<{ max_input_tokens_per_extraction: number; max_output_tokens_per_extraction: number }>(),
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
    }
    const summaries: SourceScanSummary[] = []
    for (const source of (sources.data ?? []) as ScanSource[]) {
      const summary = await scanSource(deps, { runId, leaseOwner, source })
      summaries.push(summary)
      if (summary.outcome === "lease_lost") {
        finalError = "lease_lost"
        return { status: "lease_lost", runId, sources: summaries }
      }
    }
    finalStatus = "completed"
    finalError = summaries.some((s) => s.scanStatus === "failed") ? "some_sources_failed" : null
    return { status: "completed", runId, sources: summaries }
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
