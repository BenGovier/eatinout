import { NextRequest } from "next/server"
import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { createDatabase, harness, type SupabaseLike } from "./support/pg-harness"
import type { PGlite } from "@electric-sql/pglite"

// End-to-end journey on the local database harness with mocked restaurant website content:
// approved source -> Scan now -> budget reservation -> Firecrawl -> OpenAI -> candidate -> admin review
// -> draft approval -> publication readiness checks -> published offer.
// Providers are mocked at module level; nothing leaves the process.

// Staff permission checks are covered by tests/admin-staff; these tests exercise the handlers behind them.
vi.mock("@/lib/admin/with-admin-route", () => ({ withAdminRoute: (handler: unknown) => handler }))
vi.mock("@/lib/auth-admin", () => ({
  verifyAdminToken: vi.fn(async (req: NextRequest) =>
    req.headers.get("x-test-role") === "admin" ? { success: true, userId: "admin-1" } : { success: false, message: "Unauthorized" },
  ),
}))
vi.mock("@/lib/supabase/admin", async () => ({ default: (await import("./support/pg-harness")).dbProxy }))

const PAGE = [
  "# Bella Forno - Offers",
  "Students get 25% off all main courses every Wednesday when dining in.",
  "Show a valid student card when ordering. Valid until 31 January 2027.",
  "Not available with any other offer. One discount per table.",
  "Book a table at bellaforno.example and enjoy fresh pasta made daily.",
].join("\n\n")

const v = (value: unknown, evidence: string) => ({ value, evidence })
const nul = { value: null, evidence: null }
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

const scrape = vi.fn(async () => ({
  kind: "ok" as const,
  credits: 1,
  markdown: PAGE,
  finalUrl: "https://bellaforno.example/offers",
  siteStatus: 200,
  title: "Offers",
}))
const extract = vi.fn(async () => ({
  kind: "ok" as const,
  inputTokens: 900,
  outputTokens: 120,
  content: MODEL_OUTPUT,
  refusal: false,
  truncated: false,
}))
vi.mock("@/lib/national/automation/firecrawl", async (orig) => ({ ...(await orig<object>()), firecrawlScrape: (...a: unknown[]) => scrape(...(a as [])) }))
vi.mock("@/lib/national/automation/openai", async (orig) => ({ ...(await orig<object>()), openaiExtract: (...a: unknown[]) => extract(...(a as [])) }))
vi.mock("@/lib/national/automation/target-safety", async (orig) => ({
  ...(await orig<object>()),
  defaultResolver: async () => ["93.184.216.34"],
}))

import { handleApproveCandidate, handleScanNow } from "@/lib/national/automation/discovery-handlers"
import { POST as publicationPost } from "@/app/api/admin/national/brands/[id]/offers/[offerId]/publication/route"

const SOURCE = "33333333-3333-4333-8333-333333333333"
const IMAGE = "https://cdn.example.com/bella-forno/hero.jpg"
let pg: PGlite
let db: SupabaseLike

const req = (url: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-role": "admin" },
    body: JSON.stringify(body),
  })
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows
const deps = { getDb: async () => db as never }

beforeAll(async () => {
  vi.stubEnv("NATIONAL_AUTOMATION_ENABLED", "true")
  vi.stubEnv("FIRECRAWL_API_KEY", "fc-dummy-key-not-real")
  vi.stubEnv("OPENAI_API_KEY", "sk-dummy-key-not-real")
  ;({ pg, db } = await createDatabase(`
    insert into national_brands (id, name, status, logo_url) values
      ('bella', 'Bella Forno', 'active', 'https://cdn.example.com/bella-forno/logo.png');
    insert into national_offers (id, brand_id, title, offer_image_url, publication_status)
      values ('bella-manual', 'bella', 'Kids eat free on Sundays', '${IMAGE}', 'published');
  `))
  harness.db = db
  await pg.exec(`
    update national_automation_settings set manual_scanning_enabled = true, ai_extraction_enabled = true;
    insert into national_offer_sources (id, brand_id, url, allowed_host, source_type, status, permission_verified,
      terms_verified, verified_at, verified_by, created_by, updated_by, scan_frequency_hours) values
      ('${SOURCE}', 'bella', 'https://bellaforno.example/offers', 'bellaforno.example', 'official_page', 'active',
       true, true, now(), 'admin-1', 'admin-1', 'admin-1', 24);
  `)
}, 120_000)

describe("national automation journey (mocked providers)", () => {
  it("takes an approved source from Scan now to a published offer with consistent history and usage", async () => {
    // 1. Scan now on the approved source.
    const scanRes = await handleScanNow(req("/api/admin/national/automation/scan", { source_id: SOURCE }), deps)
    const scan = await scanRes.json()
    expect(scanRes.status).toBe(200)
    expect(scan).toMatchObject({ success: true, status: "completed" })
    expect(scan.sources).toEqual([
      expect.objectContaining({ source_id: SOURCE, scan_status: "changed", extraction_status: "succeeded", candidates_new: 1, billing_unconfirmed: false }),
    ])
    expect(scrape).toHaveBeenCalledTimes(1)
    expect(extract).toHaveBeenCalledTimes(1)

    // 2. Budget reservations were made before each provider call and settled afterwards.
    const usage = await rows<{ provider: string; status: string; estimated_cost_pence: number; actual_units: number; actual_cost_pence: number; actual_input_tokens: number | null; actual_output_tokens: number | null; scan_run_id: string; dispatched_at: string | null; reserved_at: string }>(
      `select provider, status, estimated_cost_pence, actual_units, actual_cost_pence, actual_input_tokens,
              actual_output_tokens, scan_run_id, dispatched_at, reserved_at from national_api_usage order by reserved_at, provider`,
    )
    expect(usage.map((u) => [u.provider, u.status])).toEqual([
      ["firecrawl", "committed"],
      ["openai", "committed"],
    ])
    for (const u of usage) {
      expect(u.scan_run_id).toBe(scan.run_id)
      expect(u.dispatched_at).not.toBeNull()
    }
    const [fc, ai] = usage
    expect(fc).toMatchObject({ actual_units: 1, actual_cost_pence: 1 })
    expect(ai).toMatchObject({ actual_input_tokens: 900, actual_output_tokens: 120, actual_units: 1020, actual_cost_pence: 1 })

    // 3. Scan history agrees with the usage records.
    const [run] = await rows<{ status: string; sources_done: number; sources_failed: number; error_code: string | null }>(
      `select status, sources_done, sources_failed, error_code from national_scan_runs where id = $1`,
      [scan.run_id],
    )
    expect(run).toEqual({ status: "completed", sources_done: 1, sources_failed: 0, error_code: null })
    const [sourceScan] = await rows<{ id: string; status: string; firecrawl_credits: number; ai_input_tokens: number; ai_output_tokens: number }>(
      `select id, status, firecrawl_credits, ai_input_tokens, ai_output_tokens from national_source_scans where run_id = $1`,
      [scan.run_id],
    )
    expect(sourceScan).toMatchObject({ status: "changed", firecrawl_credits: fc.actual_units, ai_input_tokens: 900, ai_output_tokens: 120 })

    // 4. One pending candidate, linked to that scan and carrying verified evidence.
    const [candidate] = await rows<{ id: string; content_hash: string; review_status: string; source_scan_id: string; candidate_kind: string; extracted: Record<string, unknown> }>(
      `select id, content_hash, review_status, source_scan_id, candidate_kind, extracted from national_offer_candidates`,
    )
    expect(candidate).toMatchObject({ review_status: "pending", source_scan_id: sourceScan.id, candidate_kind: "new" })
    expect(candidate.extracted).toMatchObject({ title: "25% off main courses for students" })

    // 5. Administrator review: approve into a draft with an image the brand already uses and an affiliate link.
    const approveRes = await handleApproveCandidate(
      req(`/api/admin/national/automation/candidates/${candidate.id}/approve`, {
        review_key: randomUUID(),
        expected_content_hash: candidate.content_hash,
        offer: {
          title: "25% off main courses for students",
          deal_label: "25% off",
          description: "Students get 25% off all main courses every Wednesday.",
          terms: "Not available with any other offer. One discount per table.",
          starts_at: "2026-12-08T00:00:00Z",
          ends_at: "2027-01-31T23:59:00Z",
          redemption_method: "link",
          offer_image_url: IMAGE,
        },
        destination: { destination_url: "https://aff.example.com/bella-students" },
        replace_destination: false,
      }),
      candidate.id,
      deps,
    )
    const approval = await approveRes.json()
    expect(approveRes.status).toBe(200)
    expect(approval).toMatchObject({ success: true, result: "approved" })
    const offerId: string = approval.offer_id
    const [draft] = await rows(`select publication_status, origin, source_id from national_offers where id = $1`, [offerId])
    expect(draft).toEqual({ publication_status: "draft", origin: "automation", source_id: SOURCE })

    // 6. Publication goes through the existing readiness checks.
    const pubRes = await publicationPost(req(`/api/admin/national/brands/bella/offers/${offerId}/publication`, { action: "publish" }), {
      params: Promise.resolve({ id: "bella", offerId }),
    })
    const pub = await pubRes.json()
    expect(pubRes.status).toBe(200)
    expect(pub).toMatchObject({ success: true, message: "Offer published." })
    const [published] = await rows(`select publication_status from national_offers where id = $1`, [offerId])
    expect(published).toEqual({ publication_status: "published" })
    const [cand] = await rows(`select review_status, resulting_offer_id from national_offer_candidates where id = $1`, [candidate.id])
    expect(cand).toEqual({ review_status: "approved", resulting_offer_id: offerId })
    const [manual] = await rows(`select title, publication_status from national_offers where id = 'bella-manual'`)
    expect(manual).toEqual({ title: "Kids eat free on Sundays", publication_status: "published" })

    // 7. A repeat scan of unchanged content reuses the earlier extraction: one more scrape, no AI call, no candidate.
    const again = await (await handleScanNow(req("/api/admin/national/automation/scan", { source_id: SOURCE }), deps)).json()
    expect(again.sources[0]).toMatchObject({ scan_status: "unchanged", candidates_new: 0 })
    expect(scrape).toHaveBeenCalledTimes(2)
    expect(extract).toHaveBeenCalledTimes(1)

    // 8. Totals stay consistent across both runs.
    const [totals] = await rows<{ fc_units: number; ai_in: number; ai_out: number; reserved: number }>(
      `select coalesce(sum(actual_units) filter (where provider = 'firecrawl'), 0)::int as fc_units,
              coalesce(sum(actual_input_tokens) filter (where provider = 'openai'), 0)::int as ai_in,
              coalesce(sum(actual_output_tokens) filter (where provider = 'openai'), 0)::int as ai_out,
              count(*) filter (where status = 'reserved')::int as reserved
       from national_api_usage`,
    )
    const [scanTotals] = await rows<{ fc: number; ai_in: number; ai_out: number; runs: number }>(
      `select sum(firecrawl_credits)::int as fc, sum(ai_input_tokens)::int as ai_in, sum(ai_output_tokens)::int as ai_out,
              count(distinct run_id)::int as runs from national_source_scans`,
    )
    expect(scanTotals).toEqual({ fc: totals.fc_units, ai_in: totals.ai_in, ai_out: totals.ai_out, runs: 2 })
    expect(totals).toMatchObject({ fc_units: 2, reserved: 0 })
    expect(await rows(`select count(*)::int as n from national_offer_candidates`)).toEqual([{ n: 1 }])

    const audit = (await rows<{ action: string }>(`select action from national_admin_audit_logs order by created_at, id`)).map((a) => a.action)
    expect(audit).toEqual(
      expect.arrayContaining(["automation.scan_started", "candidate.approved", "automation.candidate_approved", "offer.published"]),
    )
  })
})
