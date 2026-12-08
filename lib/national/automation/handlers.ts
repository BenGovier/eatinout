import { NextResponse, type NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { verifyAdminToken } from "@/lib/auth-admin"
import {
  SETTINGS_COLUMNS,
  SETTINGS_ID,
  LIMIT_KEYS,
  SWITCH_KEYS,
  automationEnvironment,
  changedSettingKeys,
  summariseUsage,
  validateSettingsUpdate,
  type AutomationSettings,
  type SettingsValues,
} from "./settings"
import { SOURCE_COLUMNS, planSourceChange, sourceHealth, validateNewSource, type OfferSource } from "./sources"
import {
  KIND_MESSAGE,
  buildDbDiagnostic,
  classifyDbError,
  dbFailureStatus,
  logDbDiagnostic,
  type DbErrorLike,
  type DbFailureKind,
} from "./db-diagnostics"

export type AutomationDeps = { getDb?: () => Promise<SupabaseClient>; now?: () => Date }

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" }
const UNIQUE_VIOLATION = "23505"
const CHECK_VIOLATION = "23514"

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS })
}

export async function defaultDb(): Promise<SupabaseClient> {
  const mod = await import("@/lib/supabase/admin")
  return mod.default as SupabaseClient
}

export function isMissingTable(error: DbErrorLike) {
  return Boolean(error) && classifyDbError(error) === "missing_table"
}

function routeOf(req: NextRequest) {
  try {
    return `${req.method} ${new URL(req.url).pathname}`
  } catch {
    return req.method
  }
}

/**
 * Logs a sanitised diagnostic server-side and returns it to the (already authorised) administrator, so a
 * failure can be identified from the admin page as well as from Vercel logs.
 */
export function dbFailure(
  req: NextRequest,
  table: string,
  error: DbErrorLike,
  options: { kind?: DbFailureKind; unexpectedMessage?: string; httpStatus?: number | null } = {},
) {
  const diagnostic = buildDbDiagnostic({ error, kind: options.kind, table, route: routeOf(req), httpStatus: options.httpStatus })
  logDbDiagnostic(diagnostic)
  const message =
    diagnostic.kind === "unexpected" && options.unexpectedMessage ? options.unexpectedMessage : KIND_MESSAGE[diagnostic.kind]
  return json({ success: false, code: diagnostic.kind, message, diagnostic }, dbFailureStatus(diagnostic.kind))
}

/** Server-side admin check, identical in behaviour to the existing national routes. */
export async function authorise(req: NextRequest): Promise<{ adminId: string } | { response: NextResponse }> {
  const check = await verifyAdminToken(req)
  if (!check.success || !check.userId) {
    const forbidden = check.message === "Unauthorized - Not an admin"
    return {
      response: json({ success: false, message: forbidden ? "Forbidden" : "Unauthorized" }, forbidden ? 403 : 401),
    }
  }
  return { adminId: String(check.userId) }
}

export async function readJson(req: NextRequest): Promise<unknown> {
  try {
    return await req.json()
  } catch {
    return undefined
  }
}

function sourceSummary(source: Partial<OfferSource>) {
  return {
    brand_id: source.brand_id,
    url: source.url,
    source_type: source.source_type,
    status: source.status,
    permission_verified: source.permission_verified,
    terms_verified: source.terms_verified,
    scan_frequency_hours: source.scan_frequency_hours,
    label: source.label,
  }
}

export async function writeAudit(
  db: SupabaseClient,
  entry: {
    adminId: string
    action: string
    entityType: string
    entityId: string
    changedFields: string[]
    before: Record<string, unknown> | null
    after: Record<string, unknown> | null
  },
) {
  const { error } = await db.from("national_admin_audit_logs").insert({
    actor_user_id: entry.adminId,
    action: entry.action,
    entity_type: entry.entityType,
    entity_id: entry.entityId,
    changed_fields: entry.changedFields,
    before_summary: entry.before,
    after_summary: entry.after,
  })
  if (error) console.error("[national-automation] audit insert failed:", error.message)
  return !error
}

// ---------------------------------------------------------------------------------------------- sources

export async function handleListSources(req: NextRequest, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  const db = await (deps.getDb ?? defaultDb)()

  const { data, error } = await db
    .from("national_offer_sources")
    .select(`${SOURCE_COLUMNS}, brand:national_brands(id, name, slug, status)`)
    .order("created_at", { ascending: false })
    .limit(500)
  if (error) return dbFailure(req, "national_offer_sources", error)

  const sources = (data ?? []).map((row) => ({ ...row, health: sourceHealth(row as unknown as OfferSource) }))
  return json({ success: true, sources })
}

export async function handleCreateSource(req: NextRequest, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response

  const validation = validateNewSource(await readJson(req))
  if (!validation.ok) return json({ success: false, message: "Please fix the highlighted fields", errors: validation.errors }, 422)
  const input = validation.value
  const db = await (deps.getDb ?? defaultDb)()

  const { data: brand, error: brandError } = await db
    .from("national_brands")
    .select("id, status")
    .eq("id", input.brand_id)
    .maybeSingle()
  if (brandError) return dbFailure(req, "national_brands", brandError)
  if (!brand) return json({ success: false, message: "Brand not found", errors: { brand_id: "Brand not found" } }, 422)
  if (brand.status === "archived") {
    return json({ success: false, message: "Archived brands cannot get new sources", errors: { brand_id: "Brand is archived" } }, 422)
  }

  const { data: source, error } = await db
    .from("national_offer_sources")
    .insert({
      ...input,
      status: "pending_verification",
      permission_verified: false,
      terms_verified: false,
      created_by: auth.adminId,
      updated_by: auth.adminId,
    })
    .select(SOURCE_COLUMNS)
    .single()
  if (error?.code === UNIQUE_VIOLATION) {
    return json({ success: false, message: "This URL is already a source for this brand", errors: { url: "Already added" } }, 409)
  }
  if (error) return dbFailure(req, "national_offer_sources", error, { unexpectedMessage: "Failed to create source" })
  if (!source) return json({ success: false, message: "Failed to create source" }, 500)

  const created = source as unknown as OfferSource
  const audited = await writeAudit(db, {
    adminId: auth.adminId,
    action: "source.created",
    entityType: "national_offer_source",
    entityId: created.id,
    changedFields: ["brand_id", "url", "source_type", "label", "scan_frequency_hours", "status"],
    before: null,
    after: sourceSummary(created),
  })
  return json(
    {
      success: true,
      source: { ...created, health: sourceHealth(created) },
      ...(audited ? {} : { partial: true, warning: "Source created, but the audit entry could not be recorded" }),
    },
    201,
  )
}

export async function handleUpdateSource(req: NextRequest, id: string, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ success: false, message: "Source not found" }, 404)

  const body = await readJson(req)
  const db = await (deps.getDb ?? defaultDb)()
  const { data: current, error: loadError } = await db
    .from("national_offer_sources")
    .select(SOURCE_COLUMNS)
    .eq("id", id)
    .maybeSingle()
  if (loadError) return dbFailure(req, "national_offer_sources", loadError)
  if (!current) return json({ success: false, message: "Source not found" }, 404)

  const before = current as unknown as OfferSource
  const now = (deps.now ?? (() => new Date()))()
  const planned = planSourceChange(before, body, auth.adminId, now)
  if (!planned.ok) {
    return json({ success: false, message: Object.values(planned.errors)[0], errors: planned.errors }, planned.status)
  }

  const { data: updated, error } = await db
    .from("national_offer_sources")
    .update({ ...planned.plan.changes, updated_by: auth.adminId, updated_at: now.toISOString() })
    .eq("id", id)
    .eq("updated_at", before.updated_at)
    .select(SOURCE_COLUMNS)
    .maybeSingle()
  if (error?.code === CHECK_VIOLATION) {
    return json({ success: false, message: "Record permission and terms verification before enabling" }, 422)
  }
  if (error) return dbFailure(req, "national_offer_sources", error, { unexpectedMessage: "Failed to update source" })
  if (!updated) return json({ success: false, message: "This source changed in another session. Reload and try again." }, 409)

  const after = updated as unknown as OfferSource
  const changedFields = Object.keys(planned.plan.changes).filter(
    (key) => before[key as keyof OfferSource] !== after[key as keyof OfferSource],
  )
  const audited = await writeAudit(db, {
    adminId: auth.adminId,
    action: planned.plan.auditAction,
    entityType: "national_offer_source",
    entityId: id,
    changedFields,
    before: sourceSummary(before),
    after: sourceSummary(after),
  })
  return json({
    success: true,
    source: { ...after, health: sourceHealth(after) },
    ...(audited ? {} : { partial: true, warning: "Source updated, but the audit entry could not be recorded" }),
  })
}

// --------------------------------------------------------------------------------------------- settings

function pickValues(row: AutomationSettings): SettingsValues {
  const values = {} as SettingsValues
  for (const key of SWITCH_KEYS) values[key] = row[key]
  for (const key of LIMIT_KEYS) values[key] = row[key]
  return values
}

export async function handleGetSettings(req: NextRequest, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  const db = await (deps.getDb ?? defaultDb)()
  const now = (deps.now ?? (() => new Date()))()
  const today = now.toISOString().slice(0, 10)
  const month = `${today.slice(0, 7)}-01`

  const { data: settings, error } = await db
    .from("national_automation_settings")
    .select(SETTINGS_COLUMNS)
    .eq("id", SETTINGS_ID)
    .maybeSingle()
  if (error) return dbFailure(req, "national_automation_settings", error)
  if (!settings) return dbFailure(req, "national_automation_settings", null, { kind: "missing_settings" })

  const { data: usageRows, error: usageError } = await db
    .from("national_api_usage")
    .select("provider, status, estimated_cost_pence, estimated_units, actual_cost_pence, actual_units, usage_day")
    .eq("usage_month", month)
    .limit(10000)
  if (usageError) return dbFailure(req, "national_api_usage", usageError)

  return json({
    success: true,
    settings,
    usage: { month, ...summariseUsage((usageRows ?? []) as Parameters<typeof summariseUsage>[0], today) },
    environment: automationEnvironment(),
  })
}

export async function handleUpdateSettings(req: NextRequest, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response

  const validation = validateSettingsUpdate(await readJson(req))
  if (!validation.ok) return json({ success: false, message: "Please fix the highlighted fields", errors: validation.errors }, 422)
  const db = await (deps.getDb ?? defaultDb)()
  const now = (deps.now ?? (() => new Date()))()

  const { data: current, error: loadError } = await db
    .from("national_automation_settings")
    .select(SETTINGS_COLUMNS)
    .eq("id", SETTINGS_ID)
    .maybeSingle()
  if (loadError) return dbFailure(req, "national_automation_settings", loadError)
  if (!current) return dbFailure(req, "national_automation_settings", null, { kind: "missing_settings" })

  const beforeRow = current as unknown as AutomationSettings
  if (beforeRow.version !== validation.expectedVersion) {
    return json({ success: false, message: "Settings changed in another session. Reload and try again." }, 409)
  }
  const before = pickValues(beforeRow)
  const changed = changedSettingKeys(before, validation.values)
  if (!changed.length) return json({ success: true, settings: beforeRow, unchanged: true })

  const nextVersion = validation.expectedVersion + 1
  const { data: saved, error } = await db
    .from("national_automation_settings")
    .update({ ...validation.values, version: nextVersion, updated_by: auth.adminId, updated_at: now.toISOString() })
    .eq("id", SETTINGS_ID)
    .eq("version", validation.expectedVersion)
    .select(SETTINGS_COLUMNS)
    .maybeSingle()
  if (error) return dbFailure(req, "national_automation_settings", error, { unexpectedMessage: "Failed to save settings" })
  if (!saved) return json({ success: false, message: "Settings changed in another session. Reload and try again." }, 409)

  const pick = (values: SettingsValues) => Object.fromEntries(changed.map((key) => [key, values[key as keyof SettingsValues]]))
  const audited = await writeAudit(db, {
    adminId: auth.adminId,
    action: "automation.settings_updated",
    entityType: "national_automation_settings",
    entityId: SETTINGS_ID,
    changedFields: changed,
    before: pick(before),
    after: pick(validation.values),
  })

  if (!audited) {
    // Every settings change must be audited: undo the change rather than keep an unaudited one.
    const { error: revertError } = await db
      .from("national_automation_settings")
      .update({ ...before, version: nextVersion + 1, updated_by: auth.adminId, updated_at: new Date(now.getTime() + 1).toISOString() })
      .eq("id", SETTINGS_ID)
      .eq("version", nextVersion)
    if (revertError) console.error("[national-automation] settings revert failed:", revertError.message)
    return json({ success: false, message: "Settings were not saved because the audit entry could not be recorded." }, 500)
  }

  return json({ success: true, settings: saved, changed_fields: changed })
}

const OBSERVATION_COLUMNS =
  "id, offer_key, image_url, page_url, method, basis, heading, image_id, first_seen_at, last_seen_at, content_changed_at, superseded_at"

/** Admin provenance view: every official image matched to a promotion on this source, newest first. */
export async function handleListSourceImages(req: NextRequest, id: string, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ success: false, message: "Source not found" }, 404)

  const db = await (deps.getDb ?? defaultDb)()
  const { data, error } = await db
    .from("national_offer_image_observations")
    .select(OBSERVATION_COLUMNS)
    .eq("source_id", id)
    .order("last_seen_at", { ascending: false })
    .limit(100)
  if (error) return dbFailure(req, "national_offer_image_observations", error)

  const rows = (data ?? []) as unknown as ({ offer_key: string } & Record<string, unknown>)[]
  const keys = [...new Set(rows.map((row) => row.offer_key))]
  const titles = new Map<string, string>()
  if (keys.length > 0) {
    const { data: offers, error: offerError } = await db
      .from("national_offers")
      .select("offer_key, title")
      .eq("source_id", id)
      .in("offer_key", keys)
    if (offerError) return dbFailure(req, "national_offers", offerError)
    for (const offer of (offers ?? []) as { offer_key: string; title: string | null }[]) {
      if (offer.title) titles.set(offer.offer_key, offer.title)
    }
  }

  return json({
    success: true,
    observations: rows.map(({ offer_key, ...row }) => ({ ...row, offer_title: titles.get(offer_key) ?? null })),
  })
}
