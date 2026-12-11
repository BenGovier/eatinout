import type { NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { z } from "zod"
import { authorise, defaultDb, json, readJson, writeAudit, type AutomationDeps } from "../automation/handlers"
import { processClassificationQueue, type ClassificationDeps } from "./queue"
import { CLASSIFIER_VERSION, TAXONOMY_GROUPS, type TaxonomyGroup } from "./taxonomy"

const ID = z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/)
const NOT_INSTALLED = { success: false, code: "not_installed", message: "The offer classification update is not installed yet." }
const NOT_INSTALLED_CODES = new Set(["PGRST202", "PGRST205", "42883", "42P01", "42703"])
const isNotInstalled = (error: { code?: string } | null) => Boolean(error && NOT_INSTALLED_CODES.has(error.code ?? ""))

const setBody = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("admin"), tag_ids: z.array(z.string().min(1).max(64)).max(30) }).strict(),
  z.object({ mode: z.literal("ai") }).strict(),
])

export type TaxonomyTag = { id: string; key: string; name: string; group: TaxonomyGroup }
export type OfferClassification = {
  status: "pending" | "classified" | "needs_attention" | "admin" | "unqueued"
  adminLocked: boolean
  attempts: number
  lastErrorCode: string | null
  classifiedAt: string | null
  tagIds: string[]
  source: "ai" | "admin" | null
}

export async function loadTaxonomy(db: SupabaseClient): Promise<TaxonomyTag[] | null> {
  const { data, error } = await db
    .from("tags")
    .select("id, name, taxonomy_key, taxonomy_group")
    .not("taxonomy_key", "is", null)
    .eq("is_active", true)
    .order("name")
  if (error) {
    if (isNotInstalled(error)) return null
    throw new Error(`taxonomy unavailable: ${error.message}`)
  }
  const order = (group: string) => TAXONOMY_GROUPS.indexOf(group as TaxonomyGroup)
  return ((data ?? []) as { id: string | number; name: string; taxonomy_key: string; taxonomy_group: string }[])
    .map((t) => ({ id: String(t.id), key: t.taxonomy_key, name: t.name, group: t.taxonomy_group as TaxonomyGroup }))
    .sort((a, b) => order(a.group) - order(b.group) || a.name.localeCompare(b.name))
}

export async function loadOfferClassification(db: SupabaseClient, offerId: string): Promise<OfferClassification | null> {
  const [row, tags] = await Promise.all([
    db
      .from("national_offer_classifications")
      .select("status, admin_locked, attempts, last_error_code, classified_at")
      .eq("offer_id", offerId)
      .maybeSingle<{ status: OfferClassification["status"]; admin_locked: boolean; attempts: number; last_error_code: string | null; classified_at: string | null }>(),
    db.from("national_offer_tags").select("tag_id, source").eq("offer_id", offerId),
  ])
  if (row.error || tags.error) {
    if (isNotInstalled(row.error) || isNotInstalled(tags.error)) return null
    throw new Error(`classification unavailable: ${(row.error ?? tags.error)?.message}`)
  }
  const tagRows = (tags.data ?? []) as { tag_id: string | number; source: "ai" | "admin" }[]
  return {
    status: row.data?.status ?? "unqueued",
    adminLocked: row.data?.admin_locked ?? false,
    attempts: row.data?.attempts ?? 0,
    lastErrorCode: row.data?.last_error_code ?? null,
    classifiedAt: row.data?.classified_at ?? null,
    tagIds: tagRows.map((t) => String(t.tag_id)),
    source: tagRows.some((t) => t.source === "admin") ? "admin" : tagRows.length ? "ai" : null,
  }
}

/** Saves an administrator classification and protects it from AI. Shared by the editor and the approval queue. */
export async function saveAdminClassification(db: SupabaseClient, offerId: string, adminId: string, tagIds: string[]) {
  const { data, error } = await db.rpc("national_set_admin_classification", {
    p_offer_id: offerId,
    p_admin_id: adminId,
    p_tag_ids: [...new Set(tagIds)],
    p_lock: true,
  })
  if (error) {
    if (isNotInstalled(error)) return "not_installed" as const
    throw new Error(`classification save failed: ${error.message}`)
  }
  const row = (Array.isArray(data) ? data[0] : data) as { result: string } | null
  return (row?.result ?? "not_found") as "saved" | "invalid_tags" | "not_found"
}

export async function handleGetTaxonomy(req: NextRequest, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  const db = await (deps.getDb ?? defaultDb)()
  try {
    const tags = await loadTaxonomy(db)
    if (!tags) return json(NOT_INSTALLED, 503)
    return json({ success: true, tags })
  } catch (error) {
    console.error("[national-classification] taxonomy_failed", { message: error instanceof Error ? error.message.slice(0, 200) : "unknown" })
    return json({ success: false, message: "Failed to load categories" }, 500)
  }
}

export async function handleGetOfferClassification(req: NextRequest, offerId: string, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!ID.safeParse(offerId).success) return json({ success: false, message: "Offer not found" }, 404)
  const db = await (deps.getDb ?? defaultDb)()
  try {
    const classification = await loadOfferClassification(db, offerId)
    if (!classification) return json(NOT_INSTALLED, 503)
    return json({ success: true, classification })
  } catch (error) {
    console.error("[national-classification] load_failed", { offer_id: offerId, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" })
    return json({ success: false, message: "Failed to load categories" }, 500)
  }
}

export async function handleSetOfferClassification(req: NextRequest, offerId: string, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!ID.safeParse(offerId).success) return json({ success: false, message: "Offer not found" }, 404)
  const parsed = setBody.safeParse(await readJson(req))
  if (!parsed.success) return json({ success: false, message: "Invalid categories" }, 400)
  const db = await (deps.getDb ?? defaultDb)()
  try {
    const before = await loadOfferClassification(db, offerId)
    if (!before) return json(NOT_INSTALLED, 503)
    if (parsed.data.mode === "admin") {
      const result = await saveAdminClassification(db, offerId, auth.adminId, parsed.data.tag_ids)
      if (result === "not_installed") return json(NOT_INSTALLED, 503)
      if (result === "not_found") return json({ success: false, message: "Offer not found" }, 404)
      if (result === "invalid_tags") return json({ success: false, message: "One or more categories no longer exist" }, 400)
    } else {
      const { error } = await db.rpc("national_set_admin_classification", {
        p_offer_id: offerId,
        p_admin_id: auth.adminId,
        p_tag_ids: [],
        p_lock: false,
      })
      if (error) throw new Error(error.message)
    }
    const after = await loadOfferClassification(db, offerId)
    await writeAudit(db, {
      adminId: auth.adminId,
      action: parsed.data.mode === "admin" ? "classification.admin_set" : "classification.returned_to_ai",
      entityType: "national_offer",
      entityId: offerId,
      changedFields: ["classification"],
      before: { status: before.status, tag_ids: before.tagIds },
      after: { status: after?.status ?? null, tag_ids: after?.tagIds ?? [] },
    })
    return json({
      success: true,
      classification: after,
      message: parsed.data.mode === "admin" ? "Categories saved. AI will not change them." : "Handed back to automatic classification.",
    })
  } catch (error) {
    console.error("[national-classification] save_failed", { offer_id: offerId, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" })
    return json({ success: false, message: "Failed to save categories" }, 500)
  }
}

async function overview(db: SupabaseClient) {
  const [statuses, offers] = await Promise.all([
    db.from("national_offer_classifications").select("status").limit(20000),
    db.from("national_offers").select("id", { count: "exact", head: true }).neq("publication_status", "archived"),
  ])
  if (statuses.error) {
    if (isNotInstalled(statuses.error)) return null
    throw new Error(statuses.error.message)
  }
  const counts = { pending: 0, classified: 0, needs_attention: 0, admin: 0 }
  for (const row of (statuses.data ?? []) as { status: keyof typeof counts }[]) counts[row.status] = (counts[row.status] ?? 0) + 1
  const queued = counts.pending + counts.classified + counts.needs_attention + counts.admin
  return { ...counts, unqueued: Math.max(0, (offers.count ?? 0) - queued) }
}

export async function handleClassificationOverview(req: NextRequest, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  const db = await (deps.getDb ?? defaultDb)()
  try {
    const counts = await overview(db)
    if (!counts) return json(NOT_INSTALLED, 503)
    return json({ success: true, counts })
  } catch (error) {
    console.error("[national-classification] overview_failed", { message: error instanceof Error ? error.message.slice(0, 200) : "unknown" })
    return json({ success: false, message: "Failed to load classification status" }, 500)
  }
}

/** Queues every stored offer that has not been classified, then classifies a first batch. Never rescans websites. */
export async function handleClassificationBackfill(req: NextRequest, deps: AutomationDeps & ClassificationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  const db = await (deps.getDb ?? defaultDb)()
  try {
    const queued = await db.rpc("national_enqueue_classification_backfill", { p_classifier_version: CLASSIFIER_VERSION, p_limit: 10000 })
    if (queued.error) {
      if (isNotInstalled(queued.error)) return json(NOT_INSTALLED, 503)
      throw new Error(queued.error.message)
    }
    const run = await processClassificationQueue(db, { limit: 20, deadline: Date.now() + 90_000 }, deps)
    await writeAudit(db, {
      adminId: auth.adminId,
      action: "classification.backfill",
      entityType: "national_offer",
      entityId: "all",
      changedFields: ["classification"],
      before: null,
      after: { queued: Number(queued.data ?? 0), ...run },
    })
    const counts = await overview(db)
    const messages: Record<string, string> = {
      disabled: "Queued. Automation is switched off, so offers will be classified once it is on.",
      not_configured: "Queued. The OpenAI key is not configured, so offers will be classified once it is.",
      ai_disabled: "Queued. AI is switched off in automation settings, so offers will be classified once it is on.",
    }
    const message =
      messages[run.status] ??
      (run.budgetStopped
        ? `Classified ${run.classified}. The monthly budget is used up, so the rest wait until it resets.`
        : `Queued ${Number(queued.data ?? 0)} and classified ${run.classified}. The rest continue automatically.`)
    return json({ success: true, queued: Number(queued.data ?? 0), run, counts, message })
  } catch (error) {
    console.error("[national-classification] backfill_failed", { message: error instanceof Error ? error.message.slice(0, 200) : "unknown" })
    return json({ success: false, message: "Failed to start classification" }, 500)
  }
}
