import type { NextRequest } from "next/server"
import { z } from "zod"
import {
  authorise,
  dbFailure,
  defaultDb,
  json,
  readJson,
  writeAudit,
  type AutomationDeps,
} from "./handlers"
import { storedArtworkUrl } from "./automation-reasons"
import { buildDbDiagnostic, logDbDiagnostic, type DbErrorLike } from "./db-diagnostics"
import { runManualScan, type ManualScanResult } from "./discovery"
import { automationMasterSwitchOn } from "./jobs"
import { providerConfig } from "./provider-config"
import {
  reprocessCandidate,
  supabaseReprocessDeps,
  type ReprocessDeps,
  type ReprocessOutcome,
  type ReprocessResult,
} from "./reprocess"

const UUID = z.string().uuid()
const CANDIDATE_COLUMNS =
  "id, brand_id, source_id, source_scan_id, offer_key, content_hash, candidate_kind, matched_offer_id, extracted, evidence, review_status, reviewed_by, reviewed_at, review_note, resulting_offer_id, created_at, automation_status, automation_reasons, automation_checked_at"
const REVIEW_STATUSES = ["pending", "approved", "rejected", "superseded"] as const

/** `national_api_usage.usage_month` is a UTC date pinned to the first of the month, e.g. 2026-12-01. */
export function usageMonthKey(now: Date) {
  return `${now.toISOString().slice(0, 7)}-01`
}

// ---------------------------------------------------------------------------------------------- overview

export async function handleDiscoveryOverview(req: NextRequest, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  const db = await (deps.getDb ?? defaultDb)()
  const now = (deps.now ?? (() => new Date()))()
  const config = providerConfig()

  const nowIso = now.toISOString()
  const since = new Date(now.getTime() - METRIC_WINDOW_DAYS * 86_400_000).toISOString()
  const publishedStarted = () =>
    db
      .from("national_offers")
      .select("id", { count: "exact", head: true })
      .eq("publication_status", "published")
      .lte("starts_at", nowIso)
  // Applied automation candidates, counted from columns the installed automation migration created.
  // The audit log's timestamp and id columns are not part of the verified schema, so it is never queried here.
  const appliedCount = (kind: "new" | "changed") =>
    db
      .from("national_offer_candidates")
      .select("id", { count: "exact", head: true })
      .eq("automation_status", "applied")
      .eq("candidate_kind", kind)
      .gte("automation_checked_at", since)

  const [
    pending,
    sources,
    lastRun,
    usage,
    liveOpen,
    liveDated,
    liveAutomatedOpen,
    liveAutomatedDated,
    discovered,
    published,
    updated,
    lastSuccess,
  ] = await Promise.all([
    db.from("national_offer_candidates").select("id", { count: "exact", head: true }).eq("review_status", "pending"),
    db.from("national_offer_sources").select("id, brand_id, status, verified_at, last_scan_at, consecutive_failures"),
    db
      .from("national_scan_runs")
      .select("id, trigger_type, status, started_at, finished_at, sources_total, sources_done, sources_failed, error_code")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    db
      .from("national_api_usage")
      .select("provider, status, estimated_cost_pence, actual_cost_pence")
      .eq("usage_month", usageMonthKey(now))
      .limit(10000),
    publishedStarted().is("ends_at", null),
    publishedStarted().gt("ends_at", nowIso),
    publishedStarted().eq("origin", "automation").is("ends_at", null),
    publishedStarted().eq("origin", "automation").gt("ends_at", nowIso),
    db.from("national_offer_candidates").select("id", { count: "exact", head: true }).gte("created_at", since),
    appliedCount("new"),
    appliedCount("changed"),
    db
      .from("national_scan_runs")
      .select("finished_at")
      .eq("status", "completed")
      .not("finished_at", "is", null)
      .order("finished_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ])
  // Sources and the latest run drive the scan controls, so they stay critical. Every other figure is
  // reporting only: a failure marks that figure unavailable (never zero) and the rest of the page still loads.
  for (const [res, table] of [
    [sources, "national_offer_sources"],
    [lastRun, "national_scan_runs"],
  ] as const) {
    if (res.error) {
      return dbFailure(req, table, res.error, { unexpectedMessage: "Failed to load overview", httpStatus: res.status })
    }
  }

  const route = `${req.method} ${req.nextUrl.pathname}`
  const unavailable: { metric: string; reference: string }[] = []
  type CountResult = { count: number | null; error: DbErrorLike; status?: number }
  const countOf = (metric: string, table: string, ...results: CountResult[]): number | null => {
    const failed = results.find((r) => r.error)
    if (failed) {
      const diagnostic = buildDbDiagnostic({ error: failed.error, table, route, httpStatus: failed.status })
      logDbDiagnostic(diagnostic)
      unavailable.push({ metric, reference: diagnostic.reference })
      return null
    }
    return results.reduce((sum, r) => sum + (r.count ?? 0), 0)
  }

  const pendingCount = countOf("requiringAttention", "national_offer_candidates", pending)
  const liveOffers = countOf("liveOffers", "national_offers", liveOpen, liveDated)
  const liveAutomatedOffers = countOf("liveAutomatedOffers", "national_offers", liveAutomatedOpen, liveAutomatedDated)
  const offersDiscovered = countOf("offersDiscovered", "national_offer_candidates", discovered)
  const offersPublished = countOf("offersPublished", "national_offer_candidates", published)
  const offersUpdated = countOf("offersUpdated", "national_offer_candidates", updated)

  let lastSuccessfulScanAt: string | null = null
  if (lastSuccess.error) {
    const diagnostic = buildDbDiagnostic({ error: lastSuccess.error, table: "national_scan_runs", route, httpStatus: lastSuccess.status })
    logDbDiagnostic(diagnostic)
    unavailable.push({ metric: "lastSuccessfulScanAt", reference: diagnostic.reference })
  } else {
    lastSuccessfulScanAt = (lastSuccess.data as { finished_at: string | null } | null)?.finished_at ?? null
  }

  let spend: { spentPence: number; heldPence: number } | null = null
  if (usage.error) {
    const diagnostic = buildDbDiagnostic({ error: usage.error, table: "national_api_usage", route, httpStatus: usage.status })
    logDbDiagnostic(diagnostic)
    unavailable.push({ metric: "spend", reference: diagnostic.reference })
  } else {
    let spentPence = 0
    let heldPence = 0
    for (const row of (usage.data ?? []) as { status: string; estimated_cost_pence: number; actual_cost_pence: number | null }[]) {
      if (row.status === "committed") spentPence += row.actual_cost_pence ?? 0
      else if (row.status !== "released") heldPence += row.estimated_cost_pence ?? 0
    }
    spend = { spentPence, heldPence }
  }

  const sourceRows = (sources.data ?? []) as {
    brand_id: string
    status: string
    verified_at: string | null
    consecutive_failures: number
  }[]
  const monitored = sourceRows.filter((s) => s.status === "active" && s.verified_at)
  return json({
    success: true,
    overview: {
      pendingCandidates: pendingCount,
      metrics: {
        windowDays: METRIC_WINDOW_DAYS,
        restaurantsMonitored: new Set(monitored.map((s) => s.brand_id)).size,
        liveOffers,
        liveAutomatedOffers,
        offersDiscovered,
        offersPublished,
        offersUpdated,
        requiringAttention: pendingCount,
        lastSuccessfulScanAt,
      },
      unavailable,
      sources: {
        total: sourceRows.length,
        scannable: monitored.length,
        failing: sourceRows.filter((s) => s.consecutive_failures > 0).length,
      },
      lastRun: lastRun.data ?? null,
      spend,
      readiness: {
        masterSwitch: automationMasterSwitchOn(),
        firecrawlConfigured: Boolean(config.firecrawlApiKey),
        openaiConfigured: Boolean(config.openaiApiKey),
      },
    },
  })
}

// ---------------------------------------------------------------------------------------------- scan now

const scanBody = z.object({ source_id: UUID.optional(), refresh: z.boolean().optional() }).strict()

const METRIC_WINDOW_DAYS = 30

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export type ScanOutcome = {
  outcome: "succeeded" | "partial" | "failed"
  sourcesScanned: number
  sourcesFailed: number
  discovered: number
  published: number
  updated: number
  attention: number
  autoPublicationEnabled: boolean
}

/** Turns a completed run into the counts and sentence the dashboard shows. */
export function describeScan(result: Extract<ManualScanResult, { sources: unknown }>): { summary: ScanOutcome; message: string } {
  const sourcesScanned = result.sources.length
  const sourcesFailed = result.sources.filter((s) => s.scanStatus === "failed").length
  const a = result.automation
  const summary: ScanOutcome = {
    outcome: sourcesScanned > 0 && sourcesFailed === sourcesScanned ? "failed" : sourcesFailed > 0 ? "partial" : "succeeded",
    sourcesScanned,
    sourcesFailed,
    discovered: result.sources.reduce((n, s) => n + s.candidatesNew + s.candidatesChanged, 0),
    published: (a?.published ?? 0) + (a?.republished ?? 0),
    updated: a?.updated ?? 0,
    attention: (a?.exceptions ?? 0) + (a?.failed ?? 0),
    autoPublicationEnabled: result.autoPublicationEnabled ?? false,
  }
  if (summary.outcome === "failed") {
    const codes = [...new Set(result.sources.map((s) => s.errorCode).filter(Boolean))].map((c) => String(c).replace(/_/g, " "))
    return {
      summary,
      message: `Scan failed: ${plural(sourcesFailed, "restaurant page", "restaurant pages")} could not be read${codes.length ? ` (${codes.join(", ")})` : ""}`,
    }
  }
  // A page that was read but not extracted produced no offers to count, so "0 discovered" would be misleading.
  const notExtracted = result.sources.filter(
    (s) => s.scanStatus !== "failed" && (s.extractionStatus === "failed" || s.extractionStatus === "skipped"),
  )
  if (notExtracted.length > 0 && summary.discovered === 0 && notExtracted.length + sourcesFailed === sourcesScanned) {
    const codes = [...new Set(notExtracted.map((s) => s.errorCode).filter(Boolean))].map((c) => String(c).replace(/_/g, " "))
    const failed = notExtracted.some((s) => s.extractionStatus === "failed")
    return {
      summary: { ...summary, outcome: "failed" },
      message: `Scan incomplete: the page was read but offer extraction ${failed ? "failed" : "was skipped"}${codes.length ? ` (${codes.join(", ")})` : ""}. No offers were checked`,
    }
  }
  const parts = [plural(summary.discovered, "offer discovered", "offers discovered")]
  if (summary.autoPublicationEnabled) {
    parts.push(`${summary.published} published`)
    if (summary.updated > 0) parts.push(`${summary.updated} updated`)
    if (summary.attention > 0) {
      parts.push(`${plural(summary.attention, "candidate", "candidates")} in Review exceptions still ${summary.attention === 1 ? "needs" : "need"} attention`)
    }
  }
  let message = `Scan completed: ${parts.join(", ")}`
  if (!summary.autoPublicationEnabled) message += ". Automatic publication is off, so new offers wait in Review exceptions"
  if (sourcesFailed > 0) message += `. ${plural(sourcesFailed, "page", "pages")} could not be read`
  if (notExtracted.length > 0) message += `. Offer extraction did not complete for ${plural(notExtracted.length, "page", "pages")}`
  if (result.stoppedForTime) message += ". Some restaurants were left for the next scan"
  return { summary, message }
}

const SCAN_STATUS_HTTP: Record<ManualScanResult["status"], { status: number; message: string }> = {
  completed: { status: 200, message: "Scan finished" },
  nothing_due: { status: 200, message: "No sources are due for a scan" },
  disabled: { status: 409, message: "Scanning is switched off" },
  already_running: { status: 409, message: "A scan is already running" },
  not_configured: { status: 409, message: "Automation settings are not installed" },
  source_not_eligible: { status: 409, message: "This source is not active and verified" },
  source_busy: { status: 409, message: "This source is being scanned already" },
  lease_lost: { status: 409, message: "The scan was interrupted; try again" },
}

export async function handleScanNow(req: NextRequest, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  const parsed = scanBody.safeParse((await readJson(req)) ?? {})
  if (!parsed.success) return json({ success: false, message: "Invalid scan request" }, 400)
  const db = await (deps.getDb ?? defaultDb)()

  let result: ManualScanResult
  try {
    result = await runManualScan(db, auth.adminId, { sourceId: parsed.data.source_id, refresh: parsed.data.refresh })
  } catch (error) {
    return dbFailure(req, "scan pipeline", error as DbErrorLike, { unexpectedMessage: "Scan failed unexpectedly" })
  }
  await writeAudit(db, {
    adminId: auth.adminId,
    action: "automation.scan_started",
    entityType: parsed.data.source_id ? "national_offer_source" : "national_scan_run",
    entityId: parsed.data.source_id ?? result.runId ?? "none",
    changedFields: [],
    before: null,
    after: { status: result.status, run_id: result.runId },
  })
  const mapped = SCAN_STATUS_HTTP[result.status]
  const sources =
    "sources" in result
      ? result.sources.map((s) => ({
          source_id: s.sourceId,
          scan_status: s.scanStatus,
          extraction_status: s.extractionStatus,
          error_code: s.errorCode,
          candidates_new: s.candidatesNew,
          candidates_changed: s.candidatesChanged,
          candidates_duplicate: s.candidatesDuplicate,
          billing_unconfirmed: s.unsettledUsageIds.length > 0,
          image_sync: s.imageSync
            ? {
                images_found: s.imageSync.found,
                images_filtered: s.imageSync.filtered,
                unrecognised_hosts: s.imageSync.unrecognisedHosts,
                offers_considered: s.imageSync.offersConsidered,
                images_matched: s.imageSync.matched,
                observations_saved: s.imageSync.observationsSaved,
                images_downloaded: s.imageSync.downloaded,
                stop_reason: s.imageSync.stopReason,
              }
            : null,
        }))
      : []
  const described = "sources" in result && result.status === "completed" ? describeScan(result) : null
  return json(
    {
      success: mapped.status === 200,
      status: result.status,
      message: described?.message ?? mapped.message,
      summary: described?.summary ?? null,
      run_id: result.runId,
      sources,
    },
    mapped.status,
  )
}

// ---------------------------------------------------------------------------------------------- history

const SCAN_HISTORY_COLUMNS =
  "id, run_id, source_id, status, extraction_status, http_status, error_code, candidates_new, candidates_changed, candidates_duplicate, started_at, finished_at, source:national_offer_sources(id, url, label, brand:national_brands(id, name))"
const SCAN_HISTORY_COLUMNS_WITH_VISUAL =
  "id, run_id, source_id, status, extraction_status, http_status, error_code, candidates_new, candidates_changed, candidates_duplicate, started_at, finished_at, visual_summary, source:national_offer_sources(id, url, label, brand:national_brands(id, name))"

export async function handleScanHistory(req: NextRequest, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  const db = await (deps.getDb ?? defaultDb)()
  const sourceId = req.nextUrl.searchParams.get("source_id")
  if (sourceId !== null && !UUID.safeParse(sourceId).success) return json({ success: false, message: "Invalid source" }, 400)

  const loadScans = (withVisual: boolean) => {
    let query = withVisual
      ? db.from("national_source_scans").select(SCAN_HISTORY_COLUMNS_WITH_VISUAL)
      : db.from("national_source_scans").select(SCAN_HISTORY_COLUMNS)
    query = query.order("started_at", { ascending: false }).limit(100)
    if (sourceId) query = query.eq("source_id", sourceId)
    return query
  }
  // visual_summary arrives with the Stage 1 migration; until then the history loads without it.
  const scans = loadScans(true).then((result) =>
    result.error?.code === "42703" || result.error?.code === "PGRST204" ? loadScans(false) : result,
  )

  const [runs, scanRows] = await Promise.all([
    db
      .from("national_scan_runs")
      .select("id, trigger_type, status, requested_by, started_at, finished_at, sources_total, sources_done, sources_failed, error_code")
      .order("started_at", { ascending: false })
      .limit(30),
    scans,
  ])
  if (runs.error) return dbFailure(req, "national_scan_runs", runs.error, { unexpectedMessage: "Failed to load scan history" })
  if (scanRows.error) {
    return dbFailure(req, "national_source_scans", scanRows.error, { unexpectedMessage: "Failed to load scan history" })
  }
  return json({ success: true, runs: runs.data ?? [], scans: scanRows.data ?? [] })
}

// ---------------------------------------------------------------------------------------------- candidates

export async function handleListCandidates(req: NextRequest, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  const params = req.nextUrl.searchParams
  const status = params.get("status") ?? "pending"
  if (!(REVIEW_STATUSES as readonly string[]).includes(status)) return json({ success: false, message: "Invalid status" }, 400)
  const brandId = params.get("brand_id")
  if (brandId !== null && !/^[A-Za-z0-9_-]{1,64}$/.test(brandId)) return json({ success: false, message: "Invalid brand" }, 400)

  const db = await (deps.getDb ?? defaultDb)()
  let query = db
    .from("national_offer_candidates")
    .select(`${CANDIDATE_COLUMNS}, brand:national_brands(id, name, slug), source:national_offer_sources(id, url, label)`)
    .eq("review_status", status)
    .order("created_at", { ascending: false })
    .limit(200)
  if (brandId) query = query.eq("brand_id", brandId)
  const { data, error } = await query
  if (error) return dbFailure(req, "national_offer_candidates", error, { unexpectedMessage: "Failed to load candidates" })
  return json({ success: true, candidates: data ?? [] })
}

export async function handleGetCandidate(req: NextRequest, id: string, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!UUID.safeParse(id).success) return json({ success: false, message: "Candidate not found" }, 404)
  const db = await (deps.getDb ?? defaultDb)()

  const { data, error } = await db
    .from("national_offer_candidates")
    .select(
      `${CANDIDATE_COLUMNS}, brand:national_brands(id, name, slug, status), source:national_offer_sources(id, url, label, allowed_host), scan:national_source_scans(id, started_at, evidence_excerpt)`,
    )
    .eq("id", id)
    .maybeSingle()
  if (error) return dbFailure(req, "national_offer_candidates", error, { unexpectedMessage: "Failed to load candidate" })
  if (!data) return json({ success: false, message: "Candidate not found" }, 404)

  const candidate = data as { brand_id: string; offer_key: string; matched_offer_id: string | null; automation_reasons: unknown }
  const [existing, images] = await Promise.all([
    db
      .from("national_offers")
      .select("id, title, publication_status, origin, deal_label, description, terms, starts_at, ends_at")
      .eq("brand_id", candidate.brand_id)
      .or(
        candidate.matched_offer_id
          ? `offer_key.eq.${candidate.offer_key},id.eq.${candidate.matched_offer_id}`
          : `offer_key.eq.${candidate.offer_key}`,
      )
      .limit(5),
    db
      .from("national_offers")
      .select("offer_image_url")
      .eq("brand_id", candidate.brand_id)
      .not("offer_image_url", "is", null)
      .limit(50),
  ])
  // Artwork the automation prepared for this candidate is listed first so the form can preselect it.
  const artworkUrl = storedArtworkUrl(candidate.automation_reasons)
  const imageOptions = [
    ...new Set([
      ...(artworkUrl ? [artworkUrl] : []),
      ...((images.data ?? []) as { offer_image_url: string }[]).map((r) => r.offer_image_url),
    ]),
  ]
  const related = ((existing.data ?? []) as Record<string, unknown>[]).map(({ publication_status, ...rest }) => ({
    ...rest,
    status: publication_status,
  }))
  return json({ success: true, candidate: data, related_offers: related, image_options: imageOptions })
}

// ---------------------------------------------------------------------------------------------- review

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional()
const isoDate = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date")
  .nullable()
  .optional()

const approveBody = z
  .object({
    review_key: UUID,
    expected_content_hash: z.string().regex(/^[a-f0-9]{64}$/),
    offer: z
      .object({
        title: z.string().trim().min(3).max(200),
        deal_label: optionalText(120),
        description: optionalText(2000),
        terms: optionalText(5000),
        starts_at: isoDate,
        ends_at: isoDate,
        redemption_method: z.enum(["link", "code", "link_and_code"]),
        offer_image_url: z.string().url().max(2048).nullable().optional(),
      })
      .strict(),
    destination: z
      .object({
        destination_url: z.string().url().max(2048).nullable().optional(),
        voucher_code: optionalText(100),
        tracking_reference: optionalText(200),
      })
      .strict()
      .nullable(),
    replace_destination: z.boolean().default(false),
    note: optionalText(1000),
    publish: z.boolean().default(false),
    /** Administrator categories. Omitted means AI classifies the offer automatically. */
    tag_ids: z.array(z.string().min(1).max(64)).max(30).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const { starts_at, ends_at } = value.offer
    if (starts_at && ends_at && Date.parse(ends_at) <= Date.parse(starts_at)) {
      ctx.addIssue({ code: "custom", path: ["offer", "ends_at"], message: "End must be after start" })
    }
    const dest = value.destination
    const method = value.offer.redemption_method
    if (dest) {
      if (dest.destination_url && !/^https:\/\//i.test(dest.destination_url)) {
        ctx.addIssue({ code: "custom", path: ["destination", "destination_url"], message: "Must be an https link" })
      }
      if ((method === "link" || method === "link_and_code") && !dest.destination_url) {
        ctx.addIssue({ code: "custom", path: ["destination", "destination_url"], message: "A link is required" })
      }
      if ((method === "code" || method === "link_and_code") && !dest.voucher_code) {
        ctx.addIssue({ code: "custom", path: ["destination", "voucher_code"], message: "A voucher code is required" })
      }
    }
  })

const APPROVE_RESULT_HTTP: Record<string, { status: number; message: string }> = {
  approved: { status: 200, message: "Saved as a draft offer" },
  published: { status: 200, message: "Approved and published" },
  already_applied: { status: 200, message: "Already approved" },
  not_ready: { status: 422, message: "Not published. Nothing was saved; the candidate is still pending." },
  not_found: { status: 404, message: "Candidate not found" },
  stale: { status: 409, message: "This candidate changed or was reviewed already. Reload it." },
  superseded: { status: 409, message: "A newer version of this candidate exists" },
  review_key_conflict: { status: 409, message: "This review was already used for another action. Reload and try again." },
  offer_not_draft: { status: 409, message: "The matching offer is already live, paused or archived, so it was not changed" },
  destination_protected: { status: 409, message: "This would replace existing redemption details. Confirm replacement to continue." },
  brand_unavailable: { status: 409, message: "The brand is missing or archived" },
  invalid_image: { status: 422, message: "Choose an image already used by this brand" },
  image_not_approved: { status: 422, message: "This image is not approved for this brand. Choose another image or No image." },
  invalid_dates: { status: 422, message: "The expiry must be later than the start date" },
  offer_expired: { status: 422, message: "This offer's expiry date has already passed" },
}

export type PublicationProblem = { key: string; field?: string; reason: string }

function approveResponse(result: string, offerId: string | null, created: boolean, problems: PublicationProblem[] = []) {
  const mapped = APPROVE_RESULT_HTTP[result] ?? { status: 422, message: `Approval refused: ${result.replace(/_/g, " ")}` }
  const errors: Record<string, string> = {}
  for (const problem of problems) if (problem.field) errors[problem.field] ??= problem.reason
  return json(
    {
      success: mapped.status === 200,
      result,
      message: mapped.message,
      offer_id: offerId,
      offer_created: created,
      ...(problems.length ? { missing: problems, errors } : {}),
    },
    mapped.status,
  )
}

function readProblems(value: unknown): PublicationProblem[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((p): p is Record<string, unknown> => typeof p === "object" && p !== null)
    .map((p) => ({
      key: String(p.key ?? "unknown"),
      field: typeof p.field === "string" ? p.field : undefined,
      reason: String(p.reason ?? "Not ready"),
    }))
}

export async function handleApproveCandidate(req: NextRequest, id: string, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!UUID.safeParse(id).success) return json({ success: false, message: "Candidate not found" }, 404)
  const parsed = approveBody.safeParse(await readJson(req))
  if (!parsed.success) {
    const errors: Record<string, string> = {}
    for (const issue of parsed.error.issues) errors[issue.path.join(".")] ??= issue.message
    return json({ success: false, message: "Check the highlighted fields", errors }, 400)
  }
  const body = parsed.data
  // Same date rules as automatic publication: dates are optional, a missing start means "starts now", and a
  // known expiry that has already passed is refused.
  const now = new Date()
  if (body.offer.ends_at && Date.parse(body.offer.ends_at) <= now.getTime()) {
    return json(
      {
        success: false,
        result: "offer_expired",
        message: APPROVE_RESULT_HTTP.offer_expired.message,
        errors: { "offer.ends_at": "This date has already passed" },
      },
      422,
    )
  }
  const startsAt = body.offer.starts_at ?? now.toISOString()
  const db = await (deps.getDb ?? defaultDb)()

  const rpcName = body.publish ? "national_approve_and_publish_candidate" : "national_approve_candidate"
  const { data, error } = await db.rpc(rpcName, {
    p_candidate_id: id,
    p_admin_id: auth.adminId,
    p_review_key: body.review_key,
    p_expected_content_hash: body.expected_content_hash,
    p_offer: {
      title: body.offer.title,
      deal_label: body.offer.deal_label ?? null,
      description: body.offer.description ?? null,
      terms: body.offer.terms ?? null,
      starts_at: startsAt,
      ends_at: body.offer.ends_at ?? null,
      redemption_method: body.offer.redemption_method,
      offer_image_url: body.offer.offer_image_url ?? null,
    },
    p_destination: body.destination
      ? {
          destination_url: body.destination.destination_url ?? null,
          voucher_code: body.destination.voucher_code ?? null,
          tracking_reference: body.destination.tracking_reference ?? null,
        }
      : null,
    p_replace_destination: body.replace_destination,
    p_note: body.note ?? null,
  })
  if (error) {
    if (body.publish && (error.code === "PGRST202" || error.code === "42883")) {
      return json(
        { success: false, result: "unavailable", message: "Approve and publish is not installed yet. Nothing was saved." },
        503,
      )
    }
    return dbFailure(req, `rpc ${rpcName}`, error, { unexpectedMessage: "Approval failed; nothing was saved" })
  }
  const row = (Array.isArray(data) ? data[0] : data) as
    | { result: string; offer_id: string | null; offer_created: boolean; problems?: unknown }
    | null
  if (!row) return json({ success: false, message: "Approval failed; nothing was saved" }, 500)
  if (row.result === "approved" || row.result === "published") {
    await writeAudit(db, {
      adminId: auth.adminId,
      action: "automation.candidate_approved",
      entityType: "national_offer_candidate",
      entityId: id,
      changedFields: ["review_status"],
      before: { review_status: "pending" },
      after: {
        review_status: "approved",
        offer_id: row.offer_id,
        offer_created: row.offer_created,
        published: row.result === "published",
      },
    })
    if (body.tag_ids && row.offer_id) {
      // Categories are saved after the offer exists; a failure here never undoes the approval.
      const offerId = row.offer_id
      try {
        const { saveAdminClassification } = await import("../classification/handlers")
        const saved = await saveAdminClassification(db, offerId, auth.adminId, body.tag_ids)
        if (saved !== "saved") console.warn("[national-classification] approval_categories_not_saved", { offer_id: offerId, saved })
      } catch (error) {
        console.error("[national-classification] approval_categories_failed", {
          offer_id: offerId,
          message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
        })
      }
    }
  }
  return approveResponse(row.result, row.offer_id, row.offer_created, readProblems(row.problems))
}

/** How an administrator closed a candidate for an offer that is already live. The live offer itself is never changed here. */
const RESOLUTIONS = { kept_live: "Kept live offer unchanged", updated_manually: "Live offer updated manually in the editor" } as const

const rejectBody = z
  .object({ review_key: UUID, note: optionalText(1000), resolution: z.enum(["kept_live", "updated_manually"]).optional() })
  .strict()

function resolutionNote(resolution: keyof typeof RESOLUTIONS | undefined, note: string | null) {
  if (!resolution) return note
  const prefix = `[${RESOLUTIONS[resolution]}]`
  return (note ? `${prefix} ${note}` : prefix).slice(0, 1000)
}

const REJECT_RESULT_HTTP: Record<string, { status: number; message: string }> = {
  rejected: { status: 200, message: "Candidate rejected" },
  already_applied: { status: 200, message: "Already rejected" },
  not_found: { status: 404, message: "Candidate not found" },
  not_pending: { status: 409, message: "This candidate was reviewed already" },
  review_key_conflict: { status: 409, message: "This review was already used for another action. Reload and try again." },
}

const reprocessBody = z.object({ mode: z.enum(["pending", "rejected"]) }).strict()

const REPROCESS_HTTP: Record<ReprocessResult, number> = {
  updated: 200,
  revalidated: 200,
  restored: 200,
  not_found: 404,
  not_eligible: 409,
  scan_unavailable: 409,
  unchanged_rejected: 409,
  already_reviewed_version: 409,
  conflict: 409,
  not_matched: 422,
  fetch_failed: 502,
  extraction_failed: 502,
}

export async function handleReprocessCandidate(
  req: NextRequest,
  id: string,
  deps: AutomationDeps & { reprocess?: (db: Awaited<ReturnType<typeof defaultDb>>, adminId: string) => ReprocessDeps } = {},
) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!UUID.safeParse(id).success) return json({ success: false, message: "Candidate not found" }, 404)
  const parsed = reprocessBody.safeParse(await readJson(req))
  if (!parsed.success) return json({ success: false, message: "Invalid reprocess request" }, 400)
  const db = await (deps.getDb ?? defaultDb)()

  let result: ReprocessOutcome
  try {
    result = await reprocessCandidate((deps.reprocess ?? supabaseReprocessDeps)(db, auth.adminId), {
      candidateId: id,
      mode: parsed.data.mode,
    })
  } catch (error) {
    return dbFailure(req, "candidate reprocess", error as DbErrorLike, { unexpectedMessage: "Reprocessing failed; nothing was changed" })
  }
  if (result.steps.sourceFetched) {
    await writeAudit(db, {
      adminId: auth.adminId,
      action: "automation.candidate_reprocessed",
      entityType: "national_offer_candidate",
      entityId: id,
      changedFields: result.steps.candidateUpdated ? ["extracted", "content_hash", "automation_reasons"] : [],
      before: { review_status: parsed.data.mode },
      after: { result: result.result, candidate_id: result.candidateId, outstanding: result.outstanding },
    })
  }
  const status = REPROCESS_HTTP[result.result]
  return json(
    {
      success: status === 200,
      result: result.result,
      message: result.message,
      candidate_id: result.candidateId,
      error_code: result.errorCode,
      outstanding: result.outstanding,
      steps: {
        source_fetched: result.steps.sourceFetched,
        fresh_extraction: result.steps.freshExtraction,
        candidate_updated: result.steps.candidateUpdated,
        revalidated: result.steps.revalidated,
        new_candidates: result.steps.newCandidates,
      },
    },
    status,
  )
}

export async function handleRejectCandidate(req: NextRequest, id: string, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!UUID.safeParse(id).success) return json({ success: false, message: "Candidate not found" }, 404)
  const parsed = rejectBody.safeParse(await readJson(req))
  if (!parsed.success) return json({ success: false, message: "Invalid rejection" }, 400)
  const db = await (deps.getDb ?? defaultDb)()

  const { data, error } = await db.rpc("national_reject_candidate", {
    p_candidate_id: id,
    p_admin_id: auth.adminId,
    p_review_key: parsed.data.review_key,
    p_note: resolutionNote(parsed.data.resolution, parsed.data.note ?? null),
  })
  if (error) return dbFailure(req, "rpc national_reject_candidate", error, { unexpectedMessage: "Rejection failed" })
  // national_reject_candidate returns 'ok' on success; the API reports it as 'rejected'.
  const raw = String(Array.isArray(data) ? data[0] : data)
  const result = raw === "ok" ? "rejected" : raw
  if (result === "rejected") {
    const resolution = parsed.data.resolution ?? null
    await writeAudit(db, {
      adminId: auth.adminId,
      action: resolution ? "automation.candidate_resolved" : "automation.candidate_rejected",
      entityType: "national_offer_candidate",
      entityId: id,
      changedFields: ["review_status"],
      before: { review_status: "pending" },
      after: { review_status: "rejected", resolution },
    })
  }
  const mapped = REJECT_RESULT_HTTP[result] ?? { status: 409, message: `Rejection refused: ${result.replace(/_/g, " ")}` }
  return json({ success: mapped.status === 200, result, message: mapped.message }, mapped.status)
}
