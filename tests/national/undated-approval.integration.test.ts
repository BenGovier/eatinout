import { readFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { NextRequest } from "next/server"
import { beforeAll, describe, expect, it, vi } from "vitest"
import type { PGlite } from "@electric-sql/pglite"
import { createDatabase, harness, type SupabaseLike } from "./support/pg-harness"

// Manual approval of an undated automated candidate (e.g. "£12 Festive Lunch"), on every migration including
// 20261211120000_national_approval_optional_dates.sql. Real handlers and SQL; only admin auth is replaced.

// Staff permission checks are covered by tests/admin-staff; these tests exercise the handlers behind them.
vi.mock("@/lib/admin/with-admin-route", () => ({ withAdminRoute: (handler: unknown) => handler }))
vi.mock("@/lib/auth-admin", () => ({
  verifyAdminToken: vi.fn(async (req: NextRequest) =>
    req.headers.get("x-test-role") === "admin" ? { success: true, userId: "admin-1" } : { success: false, message: "Unauthorized" },
  ),
}))
vi.mock("@/lib/supabase/admin", async () => ({ default: (await import("./support/pg-harness")).dbProxy }))

import { handleApproveCandidate, handleGetCandidate } from "@/lib/national/automation/discovery-handlers"
import { POST as publicationPost } from "@/app/api/admin/national/brands/[id]/offers/[offerId]/publication/route"

const SOURCE = "33333333-3333-3333-3333-333333333333"
const ARTWORK = "https://cdn.example.com/national/pizzaexpress/artwork.webp"
const REDEMPTION = "https://www.pizzaexpress.com/festive-lunch"
const H = (seed: string) => seed.repeat(64).slice(0, 64)
let seq = 0
const freshKey = () => (++seq).toString(16).padStart(64, "b")

let pg: PGlite
let db: SupabaseLike

async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  const { rows } = await pg.query<T>(sql, params)
  return rows[0]
}

/** Records an undated automated candidate with an extracted redemption link and prepared artwork. */
async function undatedCandidate() {
  const key = freshKey()
  const owner = `w-${randomUUID()}`
  const run = await one<{ scan_run_id: string }>(`select * from national_start_scan_run('manual', 'admin-1', $1, 300)`, [owner])
  expect((await one<{ r: string }>(`select national_lease_source($1, $2, $3, 300) as r`, [run.scan_run_id, owner, SOURCE])).r).toBe("leased")
  const s = await one<{ url: string; allowed_host: string; brand_id: string; verified_at: string }>(
    `select url, allowed_host, brand_id, verified_at from national_offer_sources where id = $1`,
    [SOURCE],
  )
  const expected = { ...s, verified_at: new Date(s.verified_at).toISOString() }
  const extracted = {
    title: "£12 Festive Lunch",
    description: "Two courses for £12 at lunchtime.",
    terms: "Lunchtime only.",
    promotional_price: "£12",
    redemption_method: "link",
    redemption_url: REDEMPTION,
    starts_at: null,
    ends_at: null,
  }
  await one(
    `select * from national_record_source_extraction($1, $2, $3, $4::jsonb, 'changed', 200, null, null, $5, 'excerpt', 'succeeded', $6::jsonb)`,
    [run.scan_run_id, owner, SOURCE, JSON.stringify(expected), H(randomUUID().slice(0, 1)),
      JSON.stringify([{ offer_key: key, content_hash: H("1"), extracted, evidence: { title: "quote" } }])],
  )
  await pg.query(`select national_finish_scan_run($1, $2, 'completed', null)`, [run.scan_run_id, owner])
  const c = await one<{ id: string; content_hash: string }>(
    `select id, content_hash from national_offer_candidates where offer_key = $1 order by created_at desc limit 1`,
    [key],
  )
  await pg.query(
    `update national_offer_candidates set automation_status = 'exception',
       automation_reasons = $2::jsonb where id = $1`,
    [c.id, JSON.stringify(["dates_unconfirmed", { artwork_url: ARTWORK }])],
  )
  return c
}

function post(url: string, body: unknown) {
  return new NextRequest(`http://localhost${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-role": "admin" },
    body: JSON.stringify(body),
  })
}

async function detail(id: string) {
  const res = await handleGetCandidate(
    new NextRequest(`http://localhost/api/admin/national/automation/candidates/${id}`, { headers: { "x-test-role": "admin" } }),
    id,
  )
  return (await res.json()) as { image_options: string[]; candidate: { extracted: Record<string, unknown> } }
}

/** Submits exactly what the review form sends for an untouched, prefilled undated candidate. */
async function approve(c: { id: string; content_hash: string }, offer: Record<string, unknown> = {}) {
  const res = await handleApproveCandidate(
    post(`/api/admin/national/automation/candidates/${c.id}/approve`, {
      review_key: randomUUID(),
      expected_content_hash: c.content_hash,
      offer: {
        title: "£12 Festive Lunch",
        deal_label: "£12",
        description: "Two courses for £12 at lunchtime.",
        terms: "Lunchtime only.",
        starts_at: null,
        ends_at: null,
        redemption_method: "link",
        offer_image_url: ARTWORK,
        ...offer,
      },
      destination: { destination_url: REDEMPTION },
      replace_destination: false,
    }),
    c.id,
  )
  return { status: res.status, body: (await res.json()) as { success: boolean; result?: string; offer_id: string | null; message: string } }
}

async function publish(offerId: string) {
  const res = await publicationPost(post(`/api/admin/national/brands/pe/offers/${offerId}/publication`, { action: "publish" }), {
    params: Promise.resolve({ id: "pe", offerId }),
  })
  return { status: res.status, body: (await res.json()) as { success: boolean; message: string } }
}

const rpcApprove = (c: { id: string; content_hash: string }, offer: Record<string, unknown>) =>
  db.rpc("national_approve_candidate", {
    p_candidate_id: c.id,
    p_admin_id: "admin-1",
    p_review_key: randomUUID(),
    p_expected_content_hash: c.content_hash,
    p_offer: { title: "£12 Festive Lunch", redemption_method: "link", ...offer },
    p_destination: null,
    p_replace_destination: false,
    p_note: null,
  })

beforeAll(async () => {
  const created = await createDatabase(`
    insert into national_brands (id, name, slug, status, logo_url) values
      ('pe', 'PizzaExpress', 'pizzaexpress', 'active', 'https://cdn.example.com/national/pizzaexpress/logo.png');
  `)
  pg = created.pg
  db = created.db
  harness.db = db
  await pg.exec(`
    update national_automation_settings set manual_scanning_enabled = true, ai_extraction_enabled = true;
    insert into national_offer_sources (id, brand_id, url, allowed_host, source_type, status, permission_verified,
      terms_verified, verified_at, verified_by, created_by, updated_by, scan_frequency_hours) values
      ('${SOURCE}', 'pe', 'https://www.pizzaexpress.com/offers', 'www.pizzaexpress.com', 'official_page', 'active',
       true, true, now(), 'admin-1', 'admin-1', 'admin-1', 24);
  `)
  const { error } = await db.rpc("national_automation_register_image", {
    p_brand_id: "pe",
    p_kind: "authorised_source",
    p_content_sha256: "c".repeat(64),
    p_storage_path: "national/pizzaexpress/artwork.webp",
    p_public_url: ARTWORK,
    p_source_url: "https://www.pizzaexpress.com/images/festive-lunch.jpg",
    p_width: 1280,
    p_height: 720,
    p_bytes: 98_000,
  })
  if (error) throw new Error(error.message)
}, 120_000)

describe("manual approval of an undated automated candidate", () => {
  it("offers the prepared artwork first so the form preselects it", async () => {
    const c = await undatedCandidate()
    const d = await detail(c.id)
    expect(d.image_options[0]).toBe(ARTWORK)
    expect(d.candidate.extracted.redemption_url).toBe(REDEMPTION)
  })

  it("Approve as draft: no dates, prepared artwork and extracted link are accepted", async () => {
    const c = await undatedCandidate()
    const before = Date.now()
    const res = await approve(c)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ success: true, result: "approved" })
    const offer = await one<{ publication_status: string; starts_at: string; ends_at: string | null; offer_image_url: string }>(
      `select publication_status, starts_at, ends_at, offer_image_url from national_offers where id = $1`,
      [res.body.offer_id],
    )
    expect(offer.publication_status).toBe("draft")
    expect(offer.ends_at).toBeNull()
    expect(new Date(offer.starts_at).getTime()).toBeGreaterThanOrEqual(before - 1000)
    expect(offer.offer_image_url).toBe(ARTWORK)
    const dest = await one(`select destination_url from national_offer_destinations where offer_id = $1`, [res.body.offer_id])
    expect(dest).toMatchObject({ destination_url: REDEMPTION })
  })

  it("Approve and publish: the undated draft passes publication readiness", async () => {
    const c = await undatedCandidate()
    const approved = await approve(c)
    expect(approved.body.result).toBe("approved")
    const published = await publish(approved.body.offer_id!)
    expect(published.status).toBe(200)
    expect(published.body).toMatchObject({ success: true, message: "Offer published." })
  })

  it("still refuses a known expired offer", async () => {
    const c = await undatedCandidate()
    const res = await approve(c, { ends_at: "2026-01-01T23:59:59Z" })
    expect(res.status).toBe(422)
    expect(res.body.result).toBe("offer_expired")
  })

  it("still refuses an expiry before the start date", async () => {
    const c = await undatedCandidate()
    const res = await approve(c, { starts_at: "2027-03-10T00:00:00Z", ends_at: "2027-03-01T23:59:59Z" })
    expect(res.status).toBe(400)
    expect(res.body.success).toBe(false)
    expect(await one(`select 1 from national_offers where title = '£12 Festive Lunch' and starts_at = '2027-03-10T00:00:00Z'`)).toBeUndefined()
  })

  it("the RPC itself accepts a missing start and refuses expired or reversed ranges", async () => {
    const undated = await rpcApprove(await undatedCandidate(), { starts_at: null, ends_at: null })
    expect(undated.error).toBeNull()
    expect((undated.data as { result: string }[])[0].result).toBe("approved")

    const expired = await rpcApprove(await undatedCandidate(), { starts_at: "2025-01-01T00:00:00Z", ends_at: "2026-01-01T00:00:00Z" })
    expect((expired.data as { result: string }[])[0].result).toBe("offer_expired")

    const reversed = await rpcApprove(await undatedCandidate(), { starts_at: "2027-03-10T00:00:00Z", ends_at: "2027-03-01T00:00:00Z" })
    expect((reversed.data as { result: string }[])[0].result).toBe("invalid_dates")
  })

  it("the RPC refuses an image not stored for this brand", async () => {
    const res = await rpcApprove(await undatedCandidate(), { offer_image_url: "https://evil.example.com/x.jpg" })
    expect((res.data as { result: string }[])[0].result).toBe("image_not_approved")
  })

  it("rollback restores the previous function, which refused undated approvals", async () => {
    const rollback = readFileSync(`${process.cwd()}/supabase/scripts/20261211120000_national_approval_optional_dates_rollback.sql`, "utf8")
    const migration = readFileSync(`${process.cwd()}/supabase/migrations/20261211120000_national_approval_optional_dates.sql`, "utf8")
    await pg.exec(rollback)
    const old = await rpcApprove(await undatedCandidate(), { starts_at: null })
    expect((old.data as { result: string }[])[0].result).toBe("invalid_dates")
    await pg.exec(migration)
    const again = await rpcApprove(await undatedCandidate(), { starts_at: null })
    expect((again.data as { result: string }[])[0].result).toBe("approved")
  })
})
