import { NextRequest } from "next/server"
import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { createDatabase, harness, type SupabaseLike } from "./support/pg-harness"

// Runs every National Automation admin handler and scheduled-job RPC against the schema the migrations
// create (PGlite, real SQL). An invalid column, filter, embed, write key or RPC argument surfaces as a
// database error and fails here, instead of being absorbed by a permissive mock.

// Staff permission checks are covered by tests/admin-staff; these tests exercise the handlers behind them.
vi.mock("@/lib/admin/with-admin-route", () => ({ withAdminRoute: (handler: unknown) => handler }))
vi.mock("@/lib/auth-admin", () => ({
  verifyAdminToken: vi.fn(async () => ({ success: true, userId: "admin-1" })),
}))
vi.mock("@/lib/supabase/admin", async () => ({ default: (await import("./support/pg-harness")).dbProxy }))

const v = (value: unknown, evidence: string) => ({ value, evidence })
const nul = { value: null, evidence: null }
const PAGE = [
  "# Bella Forno - Offers",
  "Students get 25% off all main courses every Wednesday when dining in.",
  "Show a valid student card when ordering. Valid until 31 January 2027.",
  "Not available with any other offer. One discount per table.",
  "Book a table at bellaforno.example and enjoy fresh pasta made daily.",
].join("\n\n")
const MODEL_OUTPUT = JSON.stringify({
  offers: [
    {
      title: v("25% off main courses for students", "Students get 25% off all main courses every Wednesday"),
      deal_label: nul,
      description: v("Students get 25% off all main courses every Wednesday.", "Students get 25% off all main courses every Wednesday when dining in."),
      discount_percent: v(25, "Students get 25% off all main courses"),
      promotional_price: nul,
      voucher_code: nul,
      start_date: nul,
      expiry_date: v("2027-01-31", "Valid until 31 January 2027"),
      terms: v("Not available with any other offer. One discount per table.", "Not available with any other offer. One discount per table."),
      location_restrictions: nul,
      eligible_customers: v("Students", "Show a valid student card when ordering"),
      redemption_method: nul,
      redemption_url: nul,
    },
  ],
})

vi.mock("@/lib/national/automation/firecrawl", async (orig) => ({
  ...(await orig<object>()),
  firecrawlScrape: async () => ({ kind: "ok", credits: 1, markdown: PAGE, finalUrl: "https://bellaforno.example/offers", siteStatus: 200, title: "Offers" }),
}))
vi.mock("@/lib/national/automation/openai", async (orig) => ({
  ...(await orig<object>()),
  openaiExtract: async () => ({ kind: "ok", inputTokens: 900, outputTokens: 120, content: MODEL_OUTPUT, refusal: false, truncated: false }),
}))
vi.mock("@/lib/national/automation/target-safety", async (orig) => ({ ...(await orig<object>()), defaultResolver: async () => ["93.184.216.34"] }))

import {
  handleDiscoveryOverview,
  handleGetCandidate,
  handleListCandidates,
  handleRejectCandidate,
  handleScanHistory,
  handleScanNow,
  usageMonthKey,
} from "@/lib/national/automation/discovery-handlers"
import {
  handleCreateSource,
  handleGetSettings,
  handleListSources,
  handleUpdateSettings,
  handleUpdateSource,
} from "@/lib/national/automation/handlers"
import { leaseDueSources, recordSourceScan, startScanRun } from "@/lib/national/automation/jobs"

const SOURCE = "33333333-3333-4333-8333-333333333333"
let db: SupabaseLike
const deps = { getDb: async () => db as never }
const get = (url: string) => new NextRequest(`http://localhost${url}`)
const send = (method: string, url: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } })

async function ok(res: Response, status = 200) {
  const body = await res.json()
  expect({ status: res.status, body }).toMatchObject({ status, body: { success: true } })
  return body
}

beforeAll(async () => {
  vi.stubEnv("NATIONAL_AUTOMATION_ENABLED", "true")
  vi.stubEnv("FIRECRAWL_API_KEY", "fc-dummy-key-not-real")
  vi.stubEnv("OPENAI_API_KEY", "sk-dummy-key-not-real")
  let pg
  ;({ pg, db } = await createDatabase(`
    insert into national_brands (id, name, slug, status, logo_url) values
      ('bella', 'Bella Forno', 'bella-forno', 'active', 'https://cdn.example.com/bella-forno/logo.png');
  `))
  harness.db = db
  await pg.exec(`
    update national_automation_settings set manual_scanning_enabled = true, ai_extraction_enabled = true;
    insert into national_offer_sources (id, brand_id, url, allowed_host, source_type, status, permission_verified,
      terms_verified, verified_at, verified_by, created_by, updated_by, scan_frequency_hours) values
      ('${SOURCE}', 'bella', 'https://bellaforno.example/offers', 'bellaforno.example', 'official_page', 'active',
       true, true, now(), 'admin-1', 'admin-1', 'admin-1', 24);
  `)
  const scan = await ok(await handleScanNow(send("POST", "/api/admin/national/automation/scan", { source_id: SOURCE }), deps))
  expect(scan.sources).toEqual([expect.objectContaining({ source_id: SOURCE, candidates_new: 1 })])
  dbHandle = pg
}, 120_000)

let dbHandle: Awaited<ReturnType<typeof createDatabase>>["pg"]

describe("national automation handlers against the migrated schema", () => {
  it("overview totals this month's usage by usage_month", async () => {
    const body = await ok(await handleDiscoveryOverview(get("/api/admin/national/automation/overview"), deps))
    expect(body.overview.spend.spentPence).toBeGreaterThan(0)
    expect(body.overview.pendingCandidates).toBe(1)
    expect(body.overview.lastRun).not.toBeNull()

    const nextMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 15))
    const later = await ok(await handleDiscoveryOverview(get("/api/admin/national/automation/overview"), { ...deps, now: () => nextMonth }))
    expect(later.overview.spend).toEqual({ spentPence: 0, heldPence: 0 })
  })

  it("usage month key matches the column's first-of-month date", () => {
    expect(usageMonthKey(new Date("2026-12-31T23:59:59Z"))).toBe("2026-12-01")
    expect(usageMonthKey(new Date("2027-01-01T00:00:00Z"))).toBe("2027-01-01")
  })

  it("scan history, candidate list and candidate detail load with their embeds", async () => {
    const history = await ok(await handleScanHistory(get("/api/admin/national/automation/scans"), deps))
    expect(JSON.stringify(history)).toContain(SOURCE)

    for (const status of ["pending", "approved", "rejected", "superseded"]) {
      await ok(await handleListCandidates(get(`/api/admin/national/automation/candidates?status=${status}`), deps))
    }
    const list = await ok(await handleListCandidates(get("/api/admin/national/automation/candidates?status=pending"), deps))
    const candidates = list.candidates as { id: string }[]
    expect(candidates).toHaveLength(1)

    const detail = await ok(await handleGetCandidate(get(`/api/admin/national/automation/candidates/${candidates[0].id}`), candidates[0].id, deps))
    expect(detail.candidate.id).toBe(candidates[0].id)

    await ok(
      await handleRejectCandidate(
        send("POST", `/api/admin/national/automation/candidates/${candidates[0].id}/reject`, { review_key: randomUUID(), note: "Not relevant" }),
        candidates[0].id,
        deps,
      ),
    )
  })

  it("source list, create, update, verify and status change write valid columns", async () => {
    await ok(await handleListSources(get("/api/admin/national/automation/sources"), deps))
    const created = await ok(
      await handleCreateSource(
        send("POST", "/api/admin/national/automation/sources", {
          brand_id: "bella",
          url: "https://bellaforno.example/deals",
          label: "Deals page",
          scan_frequency_hours: 24,
        }),
        deps,
      ),
      201,
    )
    const id = created.source.id as string
    // PGlite returns timestamptz as a JS Date (millisecond precision); PostgREST returns the full value. Trim the
    // column default so the handler's updated_at concurrency check compares like production does.
    await dbHandle.query(`update national_offer_sources set updated_at = date_trunc('milliseconds', updated_at) where id = $1`, [id])
    const patch = (body: unknown) => handleUpdateSource(send("PATCH", `/api/admin/national/automation/sources/${id}`, body), id, deps)
    await ok(await patch({ action: "update", label: "Deals", scan_frequency_hours: 12 }))
    await ok(
      await patch({
        action: "verify",
        permission_verified: true,
        terms_verified: true,
        verification_note: "Checked the site terms and confirmed permission with the brand marketing team.",
      }),
    )
    await ok(await patch({ action: "set_status", status: "active" }))
    await ok(await patch({ action: "set_status", status: "paused" }))
  })

  it("settings read and full update round-trip", async () => {
    const current = await ok(await handleGetSettings(get("/api/admin/national/automation/settings"), deps))
    const { version, updated_by: _by, updated_at: _at, ...values } = current.settings
    const updated = await ok(
      await handleUpdateSettings(
        send("PUT", "/api/admin/national/automation/settings", { ...values, max_retries: 2, expected_version: version }),
        deps,
      ),
    )
    expect(updated.settings.max_retries).toBe(2)
  })

  it("scheduled-job RPCs accept the arguments the code sends", async () => {
    await dbHandle.exec(`update national_automation_settings set scheduled_scanning_enabled = true`)
    const run = await startScanRun(db as never, "scheduled", null, "worker-1")
    expect(run.result).toBe("started")
    const leased = await leaseDueSources(db as never, run.runId!, "worker-1", 5)
    expect(Array.isArray(leased)).toBe(true)
    if (leased.length) {
      const recorded = await recordSourceScan(db as never, { runId: run.runId!, leaseOwner: "worker-1", sourceId: leased[0], status: "skipped", errorCode: "test" })
      expect(recorded.result).not.toBe("lease_lost")
    }
  })
})
