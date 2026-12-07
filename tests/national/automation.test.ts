import { NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const auth = vi.hoisted(() => ({ result: { success: true, userId: "admin-1" } as Record<string, unknown> }))
vi.mock("@/lib/auth-admin", () => ({ verifyAdminToken: async () => auth.result }))

import { normaliseSourceUrl } from "@/lib/national/automation/source-url"
import { planSourceChange, sourceHealth, validateNewSource, type OfferSource } from "@/lib/national/automation/sources"
import { DEFAULT_SETTINGS, SWITCH_KEYS, LIMIT_KEYS, validateSettingsUpdate, summariseUsage } from "@/lib/national/automation/settings"
import { ManualOfferProtectedError, assertAutomationMayModifyOffer, canAutomationModifyOffer } from "@/lib/national/automation/manual-protection"
import { reserveApiBudget, startScanRun } from "@/lib/national/automation/jobs"
import { AFFILIATE_NETWORKS, isAffiliateNetwork } from "@/lib/national/affiliate-networks"
import {
  handleCreateSource,
  handleGetSettings,
  handleListSources,
  handleUpdateSettings,
  handleUpdateSource,
} from "@/lib/national/automation/handlers"

const NOW = new Date("2026-12-07T12:00:00Z")
const SOURCE_ID = "11111111-1111-4111-8111-111111111111"

type Query = { table: string; op: "select" | "insert" | "update"; payload?: Record<string, unknown>; filters: Array<[string, unknown]> }
type Reply = { data: unknown; error: { code?: string; message: string } | null }

/** Records every query and answers it through `respond`, mimicking the Supabase builder chain. */
function fakeDb(respond: (q: Query) => Reply) {
  const queries: Query[] = []
  const from = (table: string) => {
    const q: Query = { table, op: "select", filters: [] }
    const run = () => {
      queries.push(q)
      return Promise.resolve(respond(q))
    }
    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (payload: Record<string, unknown>) => ((q.op = "insert"), (q.payload = payload), builder),
      update: (payload: Record<string, unknown>) => ((q.op = "update"), (q.payload = payload), builder),
      eq: (column: string, value: unknown) => (q.filters.push([column, value]), builder),
      order: () => builder,
      limit: () => builder,
      maybeSingle: run,
      single: run,
      then: (resolve: (r: Reply) => unknown, reject: (e: unknown) => unknown) => run().then(resolve, reject),
    }
    return builder
  }
  const rpc = vi.fn()
  return { db: { from, rpc } as unknown as SupabaseClient, queries, rpc }
}

const request = (method: string, body?: unknown) =>
  new NextRequest("https://admin.test/api", {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

function source(overrides: Partial<OfferSource> = {}): OfferSource {
  return {
    id: SOURCE_ID,
    brand_id: "brand-1",
    url: "https://www.example.com/offers",
    allowed_host: "www.example.com",
    source_type: "official_page",
    label: null,
    status: "pending_verification",
    permission_verified: false,
    terms_verified: false,
    verification_note: null,
    verified_by: null,
    verified_at: null,
    scan_frequency_hours: 24,
    last_scan_at: null,
    last_success_at: null,
    consecutive_failures: 0,
    discovered_offer_count: null,
    created_by: "admin-1",
    updated_by: "admin-1",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  } as OfferSource
}

const settingsRow = (overrides: Record<string, unknown> = {}) => ({
  ...DEFAULT_SETTINGS,
  version: 1,
  updated_by: null,
  updated_at: null,
  ...overrides,
})

const settingsBody = (overrides: Record<string, unknown> = {}) => {
  const body: Record<string, unknown> = { expected_version: 1 }
  for (const key of SWITCH_KEYS) body[key] = DEFAULT_SETTINGS[key]
  for (const key of LIMIT_KEYS) body[key] = DEFAULT_SETTINGS[key]
  return { ...body, ...overrides }
}

beforeEach(() => {
  auth.result = { success: true, userId: "admin-1" }
})

describe("administrator authentication", () => {
  const calls = [
    ["list sources", (db: SupabaseClient) => handleListSources(request("GET"), { getDb: async () => db })],
    ["create source", (db: SupabaseClient) => handleCreateSource(request("POST", {}), { getDb: async () => db })],
    ["update source", (db: SupabaseClient) => handleUpdateSource(request("PATCH", {}), SOURCE_ID, { getDb: async () => db })],
    ["get settings", (db: SupabaseClient) => handleGetSettings(request("GET"), { getDb: async () => db })],
    ["update settings", (db: SupabaseClient) => handleUpdateSettings(request("PUT", {}), { getDb: async () => db })],
  ] as const

  it.each(calls)("%s rejects a missing session with 401 and never touches the database", async (_name, call) => {
    auth.result = { success: false, message: "Unauthorized - No token" }
    const { db, queries } = fakeDb(() => ({ data: null, error: null }))
    const res = await call(db)
    expect(res.status).toBe(401)
    expect(res.headers.get("Cache-Control")).toContain("no-store")
    expect(queries).toHaveLength(0)
  })

  it.each(calls)("%s rejects a non-administrator with 403", async (_name, call) => {
    auth.result = { success: false, message: "Unauthorized - Not an admin" }
    const { db, queries } = fakeDb(() => ({ data: null, error: null }))
    const res = await call(db)
    expect(res.status).toBe(403)
    expect(queries).toHaveLength(0)
  })
})

describe("source URL validation", () => {
  it("accepts and normalises a public https page", () => {
    expect(normaliseSourceUrl("  https://WWW.Example.com/offers#top ")).toEqual({
      ok: true,
      url: "https://www.example.com/offers",
      host: "www.example.com",
    })
  })

  it.each([
    ["http://www.example.com/offers", "https"],
    ["https://user:pass@example.com/", "credentials"],
    ["https://example.com:8443/", "port"],
    ["https://127.0.0.1/", "IP address"],
    ["https://[::1]/", "IP address"],
    ["https://localhost/", ""],
    ["https://intranet.internal/", ""],
    ["https://printer.local/", ""],
    ["javascript:alert(1)", "https"],
    ["not a url", ""],
    ["", "required"],
    [`https://example.com/${"a".repeat(2100)}`, "too long"],
  ])("rejects %s", (url, reason) => {
    const result = normaliseSourceUrl(url)
    expect(result.ok).toBe(false)
    if (!result.ok && reason) expect(result.error.toLowerCase()).toContain(reason.toLowerCase())
  })

  it("rejects affiliate feeds until they are supported", () => {
    const result = validateNewSource({ brand_id: "brand-1", url: "https://example.com/", source_type: "affiliate_feed" })
    expect(result.ok).toBe(false)
  })

  it("rejects unlisted scan frequencies", () => {
    const result = validateNewSource({ brand_id: "brand-1", url: "https://example.com/", scan_frequency_hours: 1 })
    expect(result).toMatchObject({ ok: false, errors: { scan_frequency_hours: expect.any(String) } })
  })

  it("adds Awin to the affiliate network list", () => {
    expect(AFFILIATE_NETWORKS).toContain("Awin")
    expect(isAffiliateNetwork("Awin")).toBe(true)
    expect(isAffiliateNetwork("awin")).toBe(false)
  })
})

describe("source approval", () => {
  it("cannot enable an unverified source", () => {
    const result = planSourceChange(source(), { action: "set_status", status: "active" }, "admin-1", NOW)
    expect(result).toMatchObject({ ok: false, status: 422 })
  })

  it("requires a verification note when both checks are confirmed", () => {
    const result = planSourceChange(
      source(),
      { action: "verify", permission_verified: true, terms_verified: true, verification_note: "ok" },
      "admin-1",
      NOW,
    )
    expect(result).toMatchObject({ ok: false, errors: { verification_note: expect.any(String) } })
  })

  it("records who verified and when", () => {
    const result = planSourceChange(
      source(),
      { action: "verify", permission_verified: true, terms_verified: true, verification_note: "Awin programme approval" },
      "admin-1",
      NOW,
    )
    expect(result).toMatchObject({
      ok: true,
      plan: { changes: { verified_by: "admin-1", verified_at: NOW.toISOString() }, auditAction: "source.verification_updated" },
    })
  })

  it("enables a fully verified source", () => {
    const verified = source({ permission_verified: true, terms_verified: true, verified_at: NOW.toISOString() })
    expect(planSourceChange(verified, { action: "set_status", status: "active" }, "admin-1", NOW)).toMatchObject({
      ok: true,
      plan: { changes: { status: "active" } },
    })
  })

  it("returns an enabled source to pending when a verification is withdrawn", () => {
    const active = source({ status: "active", permission_verified: true, terms_verified: true, verified_at: NOW.toISOString() })
    const result = planSourceChange(active, { action: "verify", permission_verified: false, terms_verified: true }, "admin-1", NOW)
    expect(result).toMatchObject({ ok: true, plan: { changes: { status: "pending_verification", verified_at: null } } })
  })

  it("refuses to change protected fields through update", () => {
    const result = planSourceChange(source(), { action: "update", url: "https://evil.example/", status: "active" }, "admin-1", NOW)
    expect(result).toMatchObject({ ok: false, errors: { url: expect.any(String), status: expect.any(String) } })
  })

  it("reports health from status and failures", () => {
    expect(sourceHealth(source())).toBe("pending")
    expect(sourceHealth(source({ status: "active" }))).toBe("not_scanned")
    expect(sourceHealth(source({ status: "active", last_scan_at: NOW.toISOString() }))).toBe("healthy")
    expect(sourceHealth(source({ status: "active", last_scan_at: NOW.toISOString(), consecutive_failures: 1 }))).toBe("degraded")
    expect(sourceHealth(source({ status: "active", last_scan_at: NOW.toISOString(), consecutive_failures: 3 }))).toBe("failing")
  })
})

describe("source endpoints", () => {
  it("creates new sources as pending verification regardless of the request body, and audits them", async () => {
    const { db, queries } = fakeDb((q) => {
      if (q.table === "national_brands") return { data: { id: "brand-1", status: "active" }, error: null }
      if (q.table === "national_offer_sources") return { data: source({ ...(q.payload as Partial<OfferSource>) }), error: null }
      return { data: null, error: null }
    })
    const res = await handleCreateSource(
      request("POST", {
        brand_id: "brand-1",
        url: "https://www.example.com/offers",
        status: "active",
        permission_verified: true,
        terms_verified: true,
      }),
      { getDb: async () => db },
    )
    expect(res.status).toBe(201)
    const insert = queries.find((q) => q.table === "national_offer_sources")!
    expect(insert.payload).toMatchObject({ status: "pending_verification", permission_verified: false, terms_verified: false, created_by: "admin-1" })
    const audit = queries.find((q) => q.table === "national_admin_audit_logs")!
    expect(audit.payload).toMatchObject({ action: "source.created", actor_user_id: "admin-1" })
  })

  it("rejects sources for archived brands", async () => {
    const { db, queries } = fakeDb(() => ({ data: { id: "brand-1", status: "archived" }, error: null }))
    const res = await handleCreateSource(request("POST", { brand_id: "brand-1", url: "https://example.com/" }), {
      getDb: async () => db,
    })
    expect(res.status).toBe(422)
    expect(queries.some((q) => q.op === "insert")).toBe(false)
  })

  it("reports a missing migration instead of failing", async () => {
    const { db } = fakeDb(() => ({ data: null, error: { code: "42P01", message: 'relation "national_offer_sources" does not exist' } }))
    const res = await handleListSources(request("GET"), { getDb: async () => db })
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ code: "migration_required" })
  })

  it("guards updates with the row's updated_at to detect concurrent edits", async () => {
    const current = source({ permission_verified: true, terms_verified: true, verified_at: NOW.toISOString() })
    const { db, queries } = fakeDb((q) => (q.op === "update" ? { data: null, error: null } : { data: current, error: null }))
    const res = await handleUpdateSource(request("PATCH", { action: "set_status", status: "active" }), SOURCE_ID, {
      getDb: async () => db,
      now: () => NOW,
    })
    expect(res.status).toBe(409)
    const update = queries.find((q) => q.op === "update")!
    expect(update.filters).toContainEqual(["updated_at", current.updated_at])
  })
})

describe("automation settings", () => {
  it("defaults every automation control to off", () => {
    for (const key of SWITCH_KEYS) expect(DEFAULT_SETTINGS[key]).toBe(false)
  })

  it("rejects limits outside the database bounds and non-boolean switches", () => {
    const result = validateSettingsUpdate(settingsBody({ max_retries: 9, monthly_budget_pence: -1, manual_scanning_enabled: "yes" }))
    expect(result).toMatchObject({
      ok: false,
      errors: { max_retries: expect.any(String), monthly_budget_pence: expect.any(String), manual_scanning_enabled: expect.any(String) },
    })
  })

  it("rejects unknown fields", () => {
    expect(validateSettingsUpdate(settingsBody({ version: 99 })).ok).toBe(false)
  })

  it("saves a change with optimistic locking and audits only the changed fields", async () => {
    const { db, queries } = fakeDb((q) => {
      if (q.table === "national_automation_settings" && q.op === "select") return { data: settingsRow(), error: null }
      if (q.op === "update") return { data: settingsRow({ ...q.payload }), error: null }
      return { data: null, error: null }
    })
    const res = await handleUpdateSettings(request("PUT", settingsBody({ manual_scanning_enabled: true })), {
      getDb: async () => db,
      now: () => NOW,
    })
    expect(res.status).toBe(200)
    const update = queries.find((q) => q.op === "update")!
    expect(update.filters).toContainEqual(["version", 1])
    expect(update.payload).toMatchObject({ version: 2, updated_by: "admin-1" })
    const audit = queries.find((q) => q.table === "national_admin_audit_logs")!
    expect(audit.payload).toMatchObject({
      action: "automation.settings_updated",
      changed_fields: ["manual_scanning_enabled"],
      before_summary: { manual_scanning_enabled: false },
      after_summary: { manual_scanning_enabled: true },
    })
  })

  it("refuses a stale version", async () => {
    const { db, queries } = fakeDb(() => ({ data: settingsRow({ version: 4 }), error: null }))
    const res = await handleUpdateSettings(request("PUT", settingsBody()), { getDb: async () => db })
    expect(res.status).toBe(409)
    expect(queries.some((q) => q.op === "update")).toBe(false)
  })

  it("reverts the change when the audit entry cannot be written", async () => {
    const { db, queries } = fakeDb((q) => {
      if (q.table === "national_admin_audit_logs") return { data: null, error: { message: "audit down" } }
      if (q.op === "update") return { data: settingsRow({ ...q.payload }), error: null }
      return { data: settingsRow(), error: null }
    })
    const res = await handleUpdateSettings(request("PUT", settingsBody({ ai_extraction_enabled: true })), {
      getDb: async () => db,
      now: () => NOW,
    })
    expect(res.status).toBe(500)
    const updates = queries.filter((q) => q.op === "update")
    expect(updates).toHaveLength(2)
    expect(updates[1].payload).toMatchObject({ ai_extraction_enabled: false, version: 3 })
    expect(updates[1].filters).toContainEqual(["version", 2])
  })

  it("separates estimated reservations from actual spend", () => {
    const summary = summariseUsage(
      [
        { provider: "firecrawl", status: "reserved", estimated_cost_pence: 10, estimated_units: 5, actual_cost_pence: null, actual_units: null, usage_day: "2026-12-07" },
        { provider: "firecrawl", status: "committed", estimated_cost_pence: 10, estimated_units: 5, actual_cost_pence: 8, actual_units: 4, usage_day: "2026-12-06" },
        { provider: "openai", status: "committed", estimated_cost_pence: 30, estimated_units: 2000, actual_cost_pence: 25, actual_units: 1800, usage_day: "2026-12-07" },
      ] as Parameters<typeof summariseUsage>[0],
      "2026-12-07",
    )
    expect(summary.actual.cost_pence).toBe(33)
    expect(summary.estimated.cost_pence).toBeGreaterThanOrEqual(summary.actual.cost_pence)
    expect(summary.pending_reservations).toBe(1)
  })
})

describe("manual offer protection", () => {
  it.each([null, undefined, "manual", "automated", "unexpected"])("blocks automation from modifying an offer with origin %s", (origin) => {
    expect(canAutomationModifyOffer({ origin })).toBe(false)
    expect(() => assertAutomationMayModifyOffer({ id: "offer-1", origin })).toThrow(ManualOfferProtectedError)
  })

  it("allows automation to modify its own offers", () => {
    expect(canAutomationModifyOffer({ origin: "automation" })).toBe(true)
    expect(() => assertAutomationMayModifyOffer({ id: "offer-1", origin: "automation" })).not.toThrow()
  })
})

describe("budget and concurrency foundations", () => {
  it("passes a single-run lease request to the database and reports its result", async () => {
    const { db, rpc } = fakeDb(() => ({ data: null, error: null }))
    rpc.mockResolvedValueOnce({ data: [{ result: "already_running", scan_run_id: null }], error: null })
    const result = await startScanRun(db, "manual", "admin-1", "worker-1")
    expect(result).toEqual({ result: "already_running", runId: null })
    expect(rpc).toHaveBeenCalledWith("national_start_scan_run", expect.objectContaining({ p_trigger: "manual", p_lease_owner: "worker-1" }))
  })

  it.each([
    ["reserved", true],
    ["already_reserved", true],
    ["budget_exceeded", false],
    ["monthly_token_limit", false],
    ["not_configured", false],
  ])("treats a %s reservation as allowed=%s", async (outcome, allowed) => {
    const { db, rpc } = fakeDb(() => ({ data: null, error: null }))
    rpc.mockResolvedValueOnce({ data: [{ result: outcome, usage_id: allowed ? "usage-1" : null }], error: null })
    const result = await reserveApiBudget(db, { provider: "firecrawl", idempotencyKey: "run-1:source-1", estimatedCostPence: 5, estimatedUnits: 1 })
    expect(result.allowed).toBe(allowed)
  })

  it("fails closed when the reservation call errors", async () => {
    const { db, rpc } = fakeDb(() => ({ data: null, error: null }))
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } })
    await expect(
      reserveApiBudget(db, { provider: "openai", idempotencyKey: "k", estimatedCostPence: 1, estimatedUnits: 1 }),
    ).rejects.toThrow()
  })
})
