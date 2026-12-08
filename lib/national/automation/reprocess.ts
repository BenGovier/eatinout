import type { SupabaseClient } from "@supabase/supabase-js"
import { buildOfferPayload, prepareOfferImage, type AutomationBrand, type AutomationSource, type OfferPayload } from "./auto-publish"
import { storedArtworkUrl } from "./automation-reasons"
import { datesOptional, type LifecycleSettings } from "./date-readiness"
import { runReprocessScan, type ManualScanResult } from "./discovery"
import type { ReprocessTarget, SourceScanSummary } from "./scan-pipeline"
import { defaultResolver } from "./target-safety"
import { SETTINGS_ID } from "./settings"

export type ReprocessMode = ReprocessTarget["mode"]

export type ReprocessResult =
  | "updated"
  | "revalidated"
  | "restored"
  | "not_found"
  | "not_eligible"
  | "scan_unavailable"
  | "fetch_failed"
  | "extraction_failed"
  | "not_matched"
  | "unchanged_rejected"
  | "already_reviewed_version"
  | "conflict"

export type ReprocessSteps = {
  sourceFetched: boolean
  freshExtraction: boolean
  candidateUpdated: boolean
  revalidated: boolean
  /** Other offers on the page recorded as new or changed candidates by this scan. */
  newCandidates: number
}

export type ReprocessOutcome = {
  result: ReprocessResult
  message: string
  steps: ReprocessSteps
  /** The candidate that now holds the fresh data (a new id only when a rejected candidate was restored). */
  candidateId: string | null
  /** Requirements still preventing publication, as automation reason codes. */
  outstanding: string[]
  errorCode: string | null
}

export type ReprocessCandidateRow = {
  id: string
  brand_id: string
  source_id: string
  offer_key: string
  content_hash: string
  review_status: string
  matched_offer_id: string | null
  automation_reasons: unknown
}

type FreshCandidate = NonNullable<SourceScanSummary["reprocessMatch"]>

export type CandidateUpdate = {
  extracted?: FreshCandidate["extracted"]
  evidence?: FreshCandidate["evidence"]
  content_hash?: string
  source_scan_id?: string | null
  automation_status: "exception" | null
  automation_reasons: unknown[]
  automation_checked_at: string
}

export type PublicationSettings = LifecycleSettings & { auto_publication_enabled: boolean }

export type ReprocessStore = {
  loadCandidate(id: string): Promise<ReprocessCandidateRow | null>
  publicationSettings(): Promise<PublicationSettings>
  context(sourceId: string, brandId: string): Promise<{ source: AutomationSource & { url: string }; brand: AutomationBrand }>
  /**
   * One conditional UPDATE: applies only while the row is still pending with the expected content hash.
   * 'conflict' when it was approved, rejected, superseded or changed meanwhile; 'duplicate_version' when the new
   * content hash already belongs to an approved or rejected candidate for the same offer.
   */
  updatePending(id: string, expectedHash: string, values: CandidateUpdate): Promise<"ok" | "conflict" | "duplicate_version">
  findPending(brandId: string, offerKey: string, contentHash: string): Promise<{ id: string } | null>
  prepareImage(input: { brand: AutomationBrand; source: AutomationSource; offer: OfferPayload }): Promise<string | null>
}

export type ReprocessDeps = {
  store: ReprocessStore
  scan(sourceId: string, target: ReprocessTarget): Promise<ManualScanResult>
  now?: () => Date
}

const NO_STEPS: ReprocessSteps = { sourceFetched: false, freshExtraction: false, candidateUpdated: false, revalidated: false, newCandidates: 0 }

const SCAN_UNAVAILABLE: Record<string, string> = {
  disabled: "Scanning is switched off, so nothing was reprocessed",
  already_running: "Another scan is running. Try again when it finishes",
  not_configured: "Automation settings are not installed",
  source_not_eligible: "This restaurant page is no longer active and verified",
  source_busy: "This restaurant page is being scanned already. Try again shortly",
  lease_lost: "The scan was interrupted before it finished. Nothing was changed",
  nothing_due: "The restaurant page could not be scanned",
  source_changed: "The restaurant page settings changed during the scan, so the result was discarded",
}

const humanCode = (code: string | null) => (code ? code.replace(/_/g, " ") : "unknown error")

function outcome(
  result: ReprocessResult,
  message: string,
  steps: ReprocessSteps,
  extra: Partial<Pick<ReprocessOutcome, "candidateId" | "outstanding" | "errorCode">> = {},
): ReprocessOutcome {
  return { result, message, steps, candidateId: extra.candidateId ?? null, outstanding: extra.outstanding ?? [], errorCode: extra.errorCode ?? null }
}

/**
 * Re-reads the candidate's restaurant page, extracts it again with the current engine and regenerates every
 * validation result. Never publishes. A pending candidate keeps its id and is updated only if nobody approved,
 * rejected or changed it meanwhile. A rejected candidate stays rejected; a changed fresh version becomes a new
 * pending candidate, and an identical one is reported without restoring anything.
 */
export async function reprocessCandidate(deps: ReprocessDeps, input: { candidateId: string; mode: ReprocessMode }): Promise<ReprocessOutcome> {
  const now = deps.now ?? (() => new Date())
  const candidate = await deps.store.loadCandidate(input.candidateId)
  if (!candidate) return outcome("not_found", "Candidate not found", NO_STEPS)
  if (candidate.review_status !== input.mode) {
    return outcome(
      "not_eligible",
      input.mode === "pending"
        ? "This candidate is no longer pending. Reload the queue"
        : "Only rejected candidates can be restored. Reload the queue",
      NO_STEPS,
    )
  }

  const scan = await deps.scan(candidate.source_id, { offerKey: candidate.offer_key, contentHash: candidate.content_hash, mode: input.mode })
  const summary = "sources" in scan && scan.status === "completed" ? scan.sources[0] : undefined
  if (!summary || summary.outcome !== "recorded") {
    const key = summary?.outcome === "source_changed" ? "source_changed" : scan.status
    return outcome("scan_unavailable", SCAN_UNAVAILABLE[key] ?? "The scan could not run. Nothing was changed", NO_STEPS, { errorCode: key })
  }

  const steps: ReprocessSteps = { ...NO_STEPS, sourceFetched: summary.scanStatus !== "failed" }
  if (summary.scanStatus === "failed") {
    return outcome("fetch_failed", `The restaurant page could not be read (${humanCode(summary.errorCode)}). The candidate was kept unchanged`, steps, {
      errorCode: summary.errorCode,
    })
  }
  steps.freshExtraction = summary.extractionStatus === "succeeded"
  if (!steps.freshExtraction) {
    return outcome("extraction_failed", `Fresh extraction failed (${humanCode(summary.errorCode)}). The candidate was kept unchanged`, steps, {
      errorCode: summary.errorCode,
    })
  }

  const fresh = summary.reprocessMatch ?? null
  const restoredNew = input.mode === "rejected" && fresh && fresh.content_hash !== candidate.content_hash ? 1 : 0
  steps.newCandidates = Math.max(0, summary.candidatesNew + summary.candidatesChanged - restoredNew)
  if (!fresh) {
    return outcome(
      "not_matched",
      "The current page no longer shows this promotion, or it could not be matched reliably. The candidate was kept unchanged",
      steps,
      { candidateId: candidate.id },
    )
  }

  const contentChanged = fresh.content_hash !== candidate.content_hash
  if (input.mode === "rejected" && !contentChanged) {
    return outcome(
      "unchanged_rejected",
      "The page still shows exactly the version you rejected, so nothing was restored. The rejection stands",
      steps,
      { candidateId: candidate.id },
    )
  }

  const [{ source, brand }, settings] = await Promise.all([
    deps.store.context(candidate.source_id, candidate.brand_id),
    deps.store.publicationSettings(),
  ])
  // Same readiness rules as automatic publication, including when missing dates are allowed.
  const { offer, blockers } = buildOfferPayload(fresh.extracted, {
    pageUrl: source.url,
    now: now(),
    lifecycleMonitoring: datesOptional(settings),
  })
  if (candidate.matched_offer_id) blockers.unshift("possible_manual_duplicate")
  const imageUrl =
    (!contentChanged ? storedArtworkUrl(candidate.automation_reasons) : null) ??
    (await deps.store.prepareImage({ brand, source, offer }).catch(() => null))
  if (!imageUrl) blockers.push("image_failed")
  if (!settings.auto_publication_enabled) blockers.push("auto_publication_disabled")

  const outstanding = [...new Set(blockers)]
  const reasons: unknown[] = outstanding.slice(0, 20)
  if (imageUrl && imageUrl.length <= 1000) reasons.push({ artwork_url: imageUrl })
  const automation = {
    automation_status: outstanding.length > 0 ? ("exception" as const) : null,
    automation_reasons: reasons,
    automation_checked_at: now().toISOString(),
  }

  if (input.mode === "rejected") {
    const restored = await deps.store.findPending(candidate.brand_id, candidate.offer_key, fresh.content_hash)
    if (!restored) {
      return outcome(
        "already_reviewed_version",
        "This version was already approved or rejected earlier, so no new candidate was created. The rejection stands",
        steps,
        { candidateId: candidate.id },
      )
    }
    const res = await deps.store.updatePending(restored.id, fresh.content_hash, automation)
    steps.candidateUpdated = true
    steps.revalidated = res === "ok"
    return outcome(
      "restored",
      res === "ok"
        ? "Restored as a new pending candidate from the current page. The original rejection is kept in history"
        : "Restored as a new pending candidate, but it changed again before its checks were saved. Reprocess it once more",
      steps,
      { candidateId: restored.id, outstanding },
    )
  }

  const res = await deps.store.updatePending(candidate.id, candidate.content_hash, {
    extracted: fresh.extracted,
    evidence: fresh.evidence,
    content_hash: fresh.content_hash,
    source_scan_id: summary.sourceScanId ?? null,
    ...automation,
  })
  if (res === "conflict") {
    return outcome(
      "conflict",
      "This candidate was approved, rejected or changed while it was being reprocessed. Nothing was overwritten. Reload the queue",
      steps,
      { candidateId: candidate.id },
    )
  }
  if (res === "duplicate_version") {
    return outcome(
      "already_reviewed_version",
      "The page now shows a version that was already approved or rejected earlier. The candidate was kept unchanged",
      steps,
      { candidateId: candidate.id },
    )
  }
  steps.candidateUpdated = contentChanged
  steps.revalidated = true
  return outcome(
    contentChanged ? "updated" : "revalidated",
    contentChanged
      ? "Updated with the current page and checked again"
      : "The page shows the same offer. Its evidence and checks were refreshed",
    steps,
    { candidateId: candidate.id, outstanding },
  )
}

const REPROCESS_COLUMNS = "id, brand_id, source_id, offer_key, content_hash, review_status, matched_offer_id, automation_reasons"

/** Production wiring: service-role reads, one conditional UPDATE per write, and the normal manual scan run. */
export function supabaseReprocessDeps(db: SupabaseClient, adminId: string): ReprocessDeps {
  const fetchDeps = { fetch, resolve: defaultResolver }
  return {
    scan: (sourceId, reprocess) => runReprocessScan(db, adminId, { sourceId, reprocess }),
    store: {
      async loadCandidate(id) {
        const { data, error } = await db.from("national_offer_candidates").select(REPROCESS_COLUMNS).eq("id", id).maybeSingle()
        if (error) throw new Error(`candidate lookup failed: ${error.message}`)
        return (data as ReprocessCandidateRow | null) ?? null
      },
      async publicationSettings() {
        const { data, error } = await db
          .from("national_automation_settings")
          .select("auto_publication_enabled, auto_expiry_enabled, scheduled_scanning_enabled")
          .eq("id", SETTINGS_ID)
          .maybeSingle<PublicationSettings>()
        if (error) throw new Error(`settings lookup failed: ${error.message}`)
        return {
          auto_publication_enabled: Boolean(data?.auto_publication_enabled),
          auto_expiry_enabled: Boolean(data?.auto_expiry_enabled),
          scheduled_scanning_enabled: Boolean(data?.scheduled_scanning_enabled),
        }
      },
      async context(sourceId, brandId) {
        const [brand, source] = await Promise.all([
          db.from("national_brands").select("id, name, status, logo_url").eq("id", brandId).maybeSingle<AutomationBrand>(),
          db
            .from("national_offer_sources")
            .select("id, brand_id, url, allowed_host, image_reuse_authorised")
            .eq("id", sourceId)
            .maybeSingle<AutomationSource & { url: string }>(),
        ])
        if (brand.error || source.error || !brand.data || !source.data) {
          throw new Error(`reprocess context failed: ${(brand.error ?? source.error)?.message ?? "missing row"}`)
        }
        return { brand: brand.data, source: source.data }
      },
      async updatePending(id, expectedHash, values) {
        const { data, error } = await db
          .from("national_offer_candidates")
          .update(values)
          .eq("id", id)
          .eq("review_status", "pending")
          .eq("content_hash", expectedHash)
          .select("id")
        if (error) {
          if (error.code === "23505") return "duplicate_version"
          throw new Error(`candidate update failed: ${error.message}`)
        }
        return (data ?? []).length > 0 ? "ok" : "conflict"
      },
      async findPending(brandId, offerKey, contentHash) {
        const { data, error } = await db
          .from("national_offer_candidates")
          .select("id")
          .eq("brand_id", brandId)
          .eq("offer_key", offerKey)
          .eq("content_hash", contentHash)
          .eq("review_status", "pending")
          .maybeSingle<{ id: string }>()
        if (error) throw new Error(`restored candidate lookup failed: ${error.message}`)
        return data ?? null
      },
      prepareImage: ({ brand, source, offer }) => prepareOfferImage(db, { brand, source, offer, markdown: null }, fetchDeps),
    },
  }
}
