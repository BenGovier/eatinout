import type { SupabaseClient } from "@supabase/supabase-js"

type DbError = { code?: string | null; message?: string | null } | null | undefined

/** The Stage 1 migration has not been applied yet: the function, table or column does not exist. */
export function isNotInstalled(error: DbError) {
  const code = error?.code ?? ""
  return code === "PGRST202" || code === "42883" || code === "42P01" || code === "PGRST205" || code === "42703" || code === "PGRST204"
}

function firstRow<T>(data: unknown): T | null {
  const row = Array.isArray(data) ? data[0] : data
  return (row ?? null) as T | null
}

export const PRESCAN_WINDOW_HOURS = 48
export const REVIEW_PERIOD_DAYS = 7

// ------------------------------------------------------------------------------------------- renewal

export type RenewalSummary = { checked: number; renewed: number; needsReview: number; failed: number; installed: boolean }

export function emptyRenewal(): RenewalSummary {
  return { checked: 0, renewed: 0, needsReview: 0, failed: 0, installed: true }
}

/**
 * Tries to renew live (or lifecycle-paused) automation offers from the source's fresh pending candidates.
 * The database decides: an unchanged promotion with a later stated expiry is renewed; anything else opens a
 * renewal review task. Offers paused by an administrator are never resumed.
 */
export async function renewFromPendingCandidates(db: SupabaseClient, sourceId: string): Promise<RenewalSummary> {
  const summary = emptyRenewal()
  const candidates = await db
    .from("national_offer_candidates")
    .select("id, brand_id, offer_key")
    .eq("source_id", sourceId)
    .eq("review_status", "pending")
    .limit(100)
  if (candidates.error) throw new Error(`renewal candidates unavailable: ${candidates.error.message}`)
  const rows = (candidates.data ?? []) as { id: string; brand_id: string; offer_key: string | null }[]
  const keys = [...new Set(rows.map((row) => row.offer_key).filter((key): key is string => Boolean(key)))]
  if (keys.length === 0) return summary

  const offers = await db
    .from("national_offers")
    .select("brand_id, offer_key")
    .eq("origin", "automation")
    .in("offer_key", keys)
    .in("publication_status", ["published", "paused"])
  if (offers.error) throw new Error(`renewal offers unavailable: ${offers.error.message}`)
  const live = new Set(((offers.data ?? []) as { brand_id: string; offer_key: string }[]).map((o) => `${o.brand_id}|${o.offer_key}`))

  for (const row of rows) {
    if (!row.offer_key || !live.has(`${row.brand_id}|${row.offer_key}`)) continue
    summary.checked += 1
    const { data, error } = await db.rpc("national_try_renew_offer", { p_candidate_id: row.id })
    if (error) {
      if (isNotInstalled(error)) return { ...summary, checked: 0, installed: false }
      summary.failed += 1
      console.error("[national-automation] renewal_failed", { candidate_id: row.id, code: error.code })
      continue
    }
    const result = firstRow<{ result: string }>(data)?.result
    if (result === "renewed") summary.renewed += 1
    else if (result === "needs_review") summary.needsReview += 1
  }
  return summary
}

// ------------------------------------------------------------------------------------------- pre-expiry scanning

/**
 * Brings forward the next scan of sources whose live offers expire or reach their review deadline within 48 hours,
 * so the scheduled run checks them before they are hidden. Returns how many sources were brought forward.
 */
export async function scheduleDeadlineRescans(
  db: SupabaseClient,
  now: Date,
  limit = 20,
): Promise<{ status: "scheduled"; sources: number } | { status: "not_installed" } | { status: "failed" }> {
  const { data, error } = await db.rpc("national_sources_due_prescan", { p_limit: limit })
  if (error) {
    if (isNotInstalled(error)) return { status: "not_installed" }
    console.error("[national-automation] prescan_lookup_failed", { code: error.code })
    return { status: "failed" }
  }
  const ids = ((data ?? []) as ({ source_id: string } | string)[])
    .map((row) => (typeof row === "string" ? row : row.source_id))
    .filter(Boolean)
  if (ids.length === 0) return { status: "scheduled", sources: 0 }
  const update = await db
    .from("national_offer_sources")
    .update({ next_scan_at: now.toISOString() })
    .in("id", ids)
    .eq("status", "active")
  if (update.error) {
    console.error("[national-automation] prescan_schedule_failed", { code: update.error.code })
    return { status: "failed" }
  }
  return { status: "scheduled", sources: ids.length }
}

// ------------------------------------------------------------------------------------------- review confirmation

export type ConfirmReviewResult =
  | { status: "renewed"; reviewDueAt: string; publicationStatus: string }
  | { status: "not_found" | "has_confirmed_expiry" | "archived" | "merchant_inactive" | "not_ready" | "not_installed" }

export async function confirmOfferReview(db: SupabaseClient, offerId: string, adminId: string): Promise<ConfirmReviewResult> {
  const { data, error } = await db.rpc("national_confirm_offer_review", { p_offer_id: offerId, p_admin_id: adminId })
  if (error) {
    if (isNotInstalled(error)) return { status: "not_installed" }
    throw new Error(`national_confirm_offer_review failed: ${error.message}`)
  }
  const row = firstRow<{ result: string; review_due_at: string | null; publication_status: string | null }>(data)
  if (row?.result === "renewed" && row.review_due_at) {
    return { status: "renewed", reviewDueAt: row.review_due_at, publicationStatus: row.publication_status ?? "published" }
  }
  if (
    row?.result === "has_confirmed_expiry" ||
    row?.result === "archived" ||
    row?.result === "merchant_inactive" ||
    row?.result === "not_ready"
  ) {
    return { status: row.result }
  }
  return { status: "not_found" }
}

// ------------------------------------------------------------------------------------------- tasks

export async function resolveAdminTask(
  db: SupabaseClient,
  taskId: string,
  adminId: string,
): Promise<"resolved" | "not_found" | "not_installed"> {
  const { data, error } = await db
    .from("national_admin_tasks")
    .update({ status: "resolved", resolved_at: new Date().toISOString(), resolved_by: adminId, updated_at: new Date().toISOString() })
    .eq("id", taskId)
    .eq("status", "open")
    .select("id, brand_id, offer_id")
  if (error) {
    if (isNotInstalled(error)) return "not_installed"
    throw new Error(`task resolve failed: ${error.message}`)
  }
  return Array.isArray(data) && data.length > 0 ? "resolved" : "not_found"
}

// ------------------------------------------------------------------------------------------- deletion

export type DeletionBlockers = { claims: number; events: number; publishedOffers: number }

export function parseBlockers(raw: unknown): DeletionBlockers {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0) || 0)
  return { claims: num(value.claims), events: num(value.events), publishedOffers: num(value.published_offers) }
}

export function canDelete(blockers: DeletionBlockers) {
  return blockers.claims === 0 && blockers.events === 0 && blockers.publishedOffers === 0
}

export async function loadDeletionBlockers(
  db: SupabaseClient,
  brandId: string,
): Promise<{ status: "ok"; blockers: DeletionBlockers } | { status: "not_installed" }> {
  const { data, error } = await db.rpc("national_brand_deletion_blockers", { p_brand_id: brandId })
  if (error) {
    if (isNotInstalled(error)) return { status: "not_installed" }
    throw new Error(`national_brand_deletion_blockers failed: ${error.message}`)
  }
  return { status: "ok", blockers: parseBlockers(data) }
}

export type DeleteBrandResult =
  | { status: "deleted" }
  | { status: "has_history"; blockers: DeletionBlockers }
  | { status: "not_found" | "confirmation_mismatch" | "not_installed" }

export async function deleteBrand(
  db: SupabaseClient,
  brandId: string,
  adminId: string,
  confirmName: string,
): Promise<DeleteBrandResult> {
  const { data, error } = await db.rpc("national_delete_brand", {
    p_brand_id: brandId,
    p_admin_id: adminId,
    p_confirm_name: confirmName,
  })
  if (error) {
    if (isNotInstalled(error)) return { status: "not_installed" }
    throw new Error(`national_delete_brand failed: ${error.message}`)
  }
  const row = firstRow<{ result: string; blockers: unknown }>(data)
  if (row?.result === "deleted") return { status: "deleted" }
  if (row?.result === "has_history") return { status: "has_history", blockers: parseBlockers(row.blockers) }
  if (row?.result === "confirmation_mismatch") return { status: "confirmation_mismatch" }
  return { status: "not_found" }
}

// ------------------------------------------------------------------------------------------- review dashboard

export type DashboardOffer = {
  id: string
  brand_id: string
  title: string | null
  origin: string | null
  publication_status: string | null
  ends_at: string | null
  review_due_at?: string | null
  lifecycle_paused_reason?: string | null
  updated_at?: string | null
}
export type DashboardBrand = { id: string; name: string; slug: string | null; status: string; logo_url: string | null }
export type DashboardSource = {
  id: string
  brand_id: string
  status: string
  url: string | null
  label: string | null
  last_scan_at: string | null
  consecutive_failures: number | null
}
export type DashboardScan = {
  id: string
  source_id: string
  started_at: string | null
  scan_status: string | null
  extraction_status: string | null
  error_code: string | null
}
export type DashboardTask = {
  id: string
  kind: string
  brand_id: string
  offer_id: string | null
  candidate_id: string | null
  detail: Record<string, unknown> | null
  created_at: string
}

export type ReviewItemKind =
  | "hidden"
  | "deadline_soon"
  | "renewal_review"
  | "verification_review"
  | "scan_failed"
  | "classification_review"
  | "setup"

export type ReviewItem = {
  key: string
  kind: ReviewItemKind
  /** Lower sorts first. */
  priority: number
  brandId: string
  brandName: string
  title: string
  detail: string
  dueAt: string | null
  offerId?: string
  taskId?: string
  candidateId?: string
  sourceId?: string
  /** One-click seven-day confirmation is possible: an undated live or review-paused offer. */
  canConfirmReview?: boolean
}

export type MerchantHealth = {
  id: string
  name: string
  slug: string | null
  status: string
  hasLogo: boolean
  activeSources: number
  liveOffers: number
  nextDeadline: string | null
  openItems: number
  lastScanAt: string | null
  lastScanFailed: boolean
  issues: string[]
}

export type DashboardInput = {
  brands: DashboardBrand[]
  offers: DashboardOffer[]
  sources: DashboardSource[]
  scans: DashboardScan[]
  tasks: DashboardTask[]
  pendingCandidates: { brand_id: string }[]
  lifecycleInstalled: boolean
}

const HOUR = 3_600_000
const HIDDEN_LOOKBACK_DAYS = 30

function deadlineOf(offer: DashboardOffer) {
  return offer.ends_at ?? offer.review_due_at ?? null
}

function formatWhen(iso: string, now: Date) {
  const diff = new Date(iso).getTime() - now.getTime()
  const hours = Math.round(Math.abs(diff) / HOUR)
  const span = hours >= 48 ? `${Math.round(hours / 24)} days` : `${hours} hour${hours === 1 ? "" : "s"}`
  return diff >= 0 ? `in ${span}` : `${span} ago`
}

const TASK_REASON: Record<string, string> = {
  no_later_expiry: "The promotion is still on the page but no later end date was found.",
  promotion_changed: "The promotion on the page changed. Check whether it replaces the live offer.",
}

/** Turns raw rows into one prioritised action list plus a health row per merchant. Pure, for testing. */
export function buildReviewDashboard(input: DashboardInput, now: Date) {
  const brandName = new Map(input.brands.map((b) => [b.id, b.name]))
  const nameOf = (id: string) => brandName.get(id) ?? "Unknown merchant"
  const items: ReviewItem[] = []
  const soon = now.getTime() + 48 * HOUR
  const hiddenSince = now.getTime() - HIDDEN_LOOKBACK_DAYS * 24 * HOUR

  for (const offer of input.offers) {
    const deadline = deadlineOf(offer)
    const undated = !offer.ends_at
    if (
      offer.publication_status === "paused" &&
      offer.lifecycle_paused_reason === "unverified" &&
      (!offer.updated_at || new Date(offer.updated_at).getTime() >= hiddenSince)
    ) {
      items.push({
        key: `hidden:${offer.id}`,
        kind: "hidden",
        priority: 0,
        brandId: offer.brand_id,
        brandName: nameOf(offer.brand_id),
        title: offer.title?.trim() || "Untitled offer",
        detail:
          "Hidden by the former 72-hour verification rule, which no longer pauses offers. Republish it if it is still running.",
        dueAt: deadline,
        offerId: offer.id,
      })
      continue
    }
    if (
      offer.publication_status === "paused" &&
      (offer.lifecycle_paused_reason === "expired" || offer.lifecycle_paused_reason === "review_overdue") &&
      (!offer.updated_at || new Date(offer.updated_at).getTime() >= hiddenSince)
    ) {
      const reviewMissed = offer.lifecycle_paused_reason === "review_overdue"
      items.push({
        key: `hidden:${offer.id}`,
        kind: "hidden",
        priority: 0,
        brandId: offer.brand_id,
        brandName: nameOf(offer.brand_id),
        title: offer.title?.trim() || "Untitled offer",
        detail: reviewMissed
          ? "Hidden because its seven-day review was missed. Confirm it is still running to show it again."
          : "Hidden because it expired. Renew it from a fresh scan or replace it.",
        dueAt: deadline,
        offerId: offer.id,
        canConfirmReview: reviewMissed && undated,
      })
      continue
    }
    if (offer.publication_status === "published" && deadline && new Date(deadline).getTime() <= soon) {
      items.push({
        key: `soon:${offer.id}`,
        kind: "deadline_soon",
        priority: 1,
        brandId: offer.brand_id,
        brandName: nameOf(offer.brand_id),
        title: offer.title?.trim() || "Untitled offer",
        detail: undated
          ? `Review due ${formatWhen(deadline, now)}. It is hidden automatically unless confirmed or renewed.`
          : `Expires ${formatWhen(deadline, now)}. A rescan is scheduled to look for a renewal.`,
        dueAt: deadline,
        offerId: offer.id,
        canConfirmReview: undated,
      })
    }
  }

  const offerTitle = new Map(input.offers.map((o) => [o.id, o.title?.trim() || "Untitled offer"]))
  for (const task of input.tasks) {
    const reason = typeof task.detail?.reason === "string" ? task.detail.reason : ""
    if (task.kind === "classification_review") {
      items.push({
        key: `task:${task.id}`,
        kind: "classification_review",
        priority: 4,
        brandId: task.brand_id,
        brandName: nameOf(task.brand_id),
        title: (task.offer_id && offerTitle.get(task.offer_id)) || "Offer categories",
        detail: "Automatic categorisation failed after three retries. Choose this offer's categories in the editor.",
        dueAt: task.created_at,
        offerId: task.offer_id ?? undefined,
        taskId: task.id,
      })
      continue
    }
    if (task.kind === "verification_review") {
      const verified = typeof task.detail?.last_verified_at === "string" ? task.detail.last_verified_at : null
      items.push({
        key: `task:${task.id}`,
        kind: "verification_review",
        priority: 2,
        brandId: task.brand_id,
        brandName: nameOf(task.brand_id),
        title: (task.offer_id && offerTitle.get(task.offer_id)) || "Verification check",
        detail: `Not confirmed by a complete scan ${
          verified ? `since ${formatWhen(verified, now)}` : "yet"
        }. A rescan has been requested. The offer stays live until its expiry or review deadline.`,
        dueAt: task.created_at,
        offerId: task.offer_id ?? undefined,
        taskId: task.id,
      })
      continue
    }
    items.push({
      key: `task:${task.id}`,
      kind: "renewal_review",
      priority: 2,
      brandId: task.brand_id,
      brandName: nameOf(task.brand_id),
      title: (task.offer_id && offerTitle.get(task.offer_id)) || "Renewal check",
      detail: TASK_REASON[reason] ?? "A renewal could not be verified automatically.",
      dueAt: task.created_at,
      offerId: task.offer_id ?? undefined,
      taskId: task.id,
      candidateId: task.candidate_id ?? undefined,
    })
  }

  const sourceById = new Map(input.sources.map((s) => [s.id, s]))
  const latestScan = new Map<string, DashboardScan>()
  for (const scan of input.scans) {
    const current = latestScan.get(scan.source_id)
    if (!current || (scan.started_at ?? "") > (current.started_at ?? "")) latestScan.set(scan.source_id, scan)
  }
  for (const scan of latestScan.values()) {
    const failed = scan.scan_status === "failed" || scan.extraction_status === "failed"
    const source = sourceById.get(scan.source_id)
    if (!failed || !source || source.status !== "active") continue
    items.push({
      key: `scan:${scan.id}`,
      kind: "scan_failed",
      priority: 3,
      brandId: source.brand_id,
      brandName: nameOf(source.brand_id),
      title: source.label || source.url || "Offer source",
      detail: `The latest scan failed${scan.error_code ? ` (${scan.error_code})` : ""}${
        (source.consecutive_failures ?? 0) > 1 ? `, ${source.consecutive_failures} times in a row` : ""
      }.`,
      dueAt: scan.started_at,
      sourceId: source.id,
    })
  }

  const merchants: MerchantHealth[] = input.brands.map((brand) => {
    const sources = input.sources.filter((s) => s.brand_id === brand.id)
    const activeSources = sources.filter((s) => s.status === "active")
    const live = input.offers.filter((o) => o.brand_id === brand.id && o.publication_status === "published")
    const deadlines = live.map(deadlineOf).filter((d): d is string => Boolean(d)).sort()
    const scans = sources.map((s) => latestScan.get(s.id)).filter((s): s is DashboardScan => Boolean(s))
    const lastScan = scans.sort((a, b) => (b.started_at ?? "").localeCompare(a.started_at ?? ""))[0]
    const lastScanAt = sources.map((s) => s.last_scan_at).filter((d): d is string => Boolean(d)).sort().at(-1) ?? null
    const issues: string[] = []
    if (brand.status !== "archived") {
      if (!brand.logo_url) issues.push("No logo")
      if (activeSources.length === 0) issues.push("No active offer source")
      if (brand.status !== "active") issues.push("Not active")
      else if (live.length === 0) issues.push("No live offers")
    }
    return {
      id: brand.id,
      name: brand.name,
      slug: brand.slug,
      status: brand.status,
      hasLogo: Boolean(brand.logo_url),
      activeSources: activeSources.length,
      liveOffers: live.length,
      nextDeadline: deadlines[0] ?? null,
      openItems: 0,
      lastScanAt,
      lastScanFailed: Boolean(lastScan && (lastScan.scan_status === "failed" || lastScan.extraction_status === "failed")),
      issues,
    }
  })

  for (const merchant of merchants) {
    if (merchant.status === "archived" || merchant.issues.length === 0) continue
    items.push({
      key: `setup:${merchant.id}`,
      kind: "setup",
      priority: 4,
      brandId: merchant.id,
      brandName: merchant.name,
      title: "Finish setting up",
      detail: merchant.issues.join(" · "),
      dueAt: null,
    })
  }

  items.sort(
    (a, b) =>
      a.priority - b.priority ||
      (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999") ||
      a.brandName.localeCompare(b.brandName),
  )
  const openByBrand = new Map<string, number>()
  for (const item of items) if (item.kind !== "setup") openByBrand.set(item.brandId, (openByBrand.get(item.brandId) ?? 0) + 1)
  for (const merchant of merchants) merchant.openItems = openByBrand.get(merchant.id) ?? 0
  merchants.sort((a, b) => b.openItems - a.openItems || a.name.localeCompare(b.name))

  const pendingByBrand = new Map<string, number>()
  for (const row of input.pendingCandidates) pendingByBrand.set(row.brand_id, (pendingByBrand.get(row.brand_id) ?? 0) + 1)

  return {
    generatedAt: now.toISOString(),
    lifecycleInstalled: input.lifecycleInstalled,
    counts: {
      hidden: items.filter((i) => i.kind === "hidden").length,
      deadlineSoon: items.filter((i) => i.kind === "deadline_soon").length,
      renewalReview: items.filter((i) => i.kind === "renewal_review").length,
      verificationReview: items.filter((i) => i.kind === "verification_review").length,
      scanFailed: items.filter((i) => i.kind === "scan_failed").length,
      classificationReview: items.filter((i) => i.kind === "classification_review").length,
      setup: items.filter((i) => i.kind === "setup").length,
      pendingApprovals: input.pendingCandidates.length,
    },
    items,
    merchants: merchants.map((m) => ({ ...m, pendingApprovals: pendingByBrand.get(m.id) ?? 0 })),
  }
}

export type ReviewDashboard = ReturnType<typeof buildReviewDashboard>

const OFFER_COLUMNS_FULL = "id, brand_id, title, origin, publication_status, ends_at, review_due_at, lifecycle_paused_reason, updated_at"
const OFFER_COLUMNS_BASIC = "id, brand_id, title, origin, publication_status, ends_at, updated_at"

/** Loads the rows the dashboard needs. Works before the migration is applied, without lifecycle detail. */
export async function loadReviewDashboard(db: SupabaseClient, now: Date): Promise<ReviewDashboard> {
  const since = new Date(now.getTime() - 7 * 24 * HOUR).toISOString()
  const offerFilter = (columns: string) =>
    db.from("national_offers").select(columns).in("publication_status", ["published", "paused"]).limit(2000)

  const [brands, offersFull, sources, scans, tasks, pending] = await Promise.all([
    db.from("national_brands").select("id, name, slug, status, logo_url").order("name").limit(1000),
    offerFilter(OFFER_COLUMNS_FULL),
    db.from("national_offer_sources").select("id, brand_id, status, url, label, last_scan_at, consecutive_failures").limit(2000),
    db
      .from("national_source_scans")
      .select("id, source_id, started_at, scan_status, extraction_status, error_code")
      .gte("started_at", since)
      .order("started_at", { ascending: false })
      .limit(1000),
    db
      .from("national_admin_tasks")
      .select("id, kind, brand_id, offer_id, candidate_id, detail, created_at")
      .eq("status", "open")
      .order("created_at")
      .limit(500),
    db.from("national_offer_candidates").select("brand_id").eq("review_status", "pending").limit(2000),
  ])

  if (brands.error) throw new Error(`brands unavailable: ${brands.error.message}`)
  if (sources.error) throw new Error(`sources unavailable: ${sources.error.message}`)
  let lifecycleInstalled = true
  let offers = offersFull
  if (offers.error && isNotInstalled(offers.error)) {
    lifecycleInstalled = false
    offers = await offerFilter(OFFER_COLUMNS_BASIC)
  }
  if (offers.error) throw new Error(`offers unavailable: ${offers.error.message}`)
  if (tasks.error && !isNotInstalled(tasks.error)) throw new Error(`tasks unavailable: ${tasks.error.message}`)
  if (tasks.error) lifecycleInstalled = false

  return buildReviewDashboard(
    {
      brands: (brands.data ?? []) as DashboardBrand[],
      offers: (offers.data ?? []) as unknown as DashboardOffer[],
      sources: (sources.data ?? []) as DashboardSource[],
      scans: scans.error ? [] : ((scans.data ?? []) as DashboardScan[]),
      tasks: tasks.error ? [] : ((tasks.data ?? []) as DashboardTask[]),
      pendingCandidates: pending.error ? [] : ((pending.data ?? []) as { brand_id: string }[]),
      lifecycleInstalled,
    },
    now,
  )
}
