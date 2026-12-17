import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { PGlite } from "@electric-sql/pglite"
import { beforeEach, describe, expect, it } from "vitest"
import { createDatabase } from "./support/pg-harness"

const supabaseDir = join(__dirname, "..", "..", "supabase")
const read = (path: string) => readFileSync(join(supabaseDir, path), "utf8")

const merchantPages = read("migrations/20261213120000_national_merchant_pages.sql")
const transcriptions = read("migrations/20261214120000_national_image_transcriptions.sql")
const migration = read("migrations/20261215120000_national_merchant_management.sql")
const verify = read("scripts/20261215120000_national_merchant_management_verify.sql")

const KEY = "a".repeat(64)
const HASH = "b".repeat(64)
const SOURCE = "00000000-0000-4000-8000-000000000001"
const RUN = "00000000-0000-4000-8000-000000000002"

const SEED = `
  alter table public.national_offer_events add column event_type text, add column offer_id text, add column user_id text,
    add column event_key text, add column occurred_at timestamptz not null default now();
  insert into national_brands (id, name, slug, status, logo_url) values
    ('b-live', 'Live Brand', 'live-brand', 'active', 'https://cdn.example.com/logo.png');
`

// Created after the foundations migration, so automation tables exist.
const FIXTURES = `
  insert into national_offer_sources (id, brand_id, source_type, url, allowed_host, status, permission_verified,
    terms_verified, verified_by, verified_at, created_by, updated_by)
  values ('${SOURCE}', 'b-live', 'official_page', 'https://www.example.com/offers', 'www.example.com', 'active',
    true, true, 'admin-1', now(), 'admin-1', 'admin-1');
  insert into national_scan_runs (id, trigger_type, lease_owner) values ('${RUN}', 'scheduled', 'test');
  insert into national_offers (id, brand_id, title, deal_label, description, terms, starts_at, ends_at,
    redemption_method, publication_status, origin, source_id, offer_key)
  values ('o-auto', 'b-live', 'Half price pizza', '50% off', 'Half price pizzas.', 'Online orders only.',
    now() - interval '10 days', now() + interval '1 day', 'code', 'draft', 'automation', '${SOURCE}', '${KEY}');
  insert into national_offer_destinations (offer_id, voucher_code) values ('o-auto', 'PIZZA50');
  update national_offers set publication_status = 'published' where id = 'o-auto';
`

let pg: PGlite
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await pg.query<T>(sql, params)).rows[0]

const laterDate = () => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
const extracted = (overrides: Record<string, unknown> = {}) => ({
  title: "Half price pizza",
  deal_label: "50% off",
  terms: "Online orders only.",
  redemption_method: "code",
  voucher_code: "PIZZA50",
  ends_on: laterDate(),
  ...overrides,
})

async function candidate(opts: { scanAge?: string; scanStatus?: string; ext?: Record<string, unknown> } = {}) {
  // Only one pending candidate per offer is allowed, as in production.
  await pg.query(`update national_offer_candidates set review_status = 'superseded' where review_status = 'pending'`)
  const scan = await one<{ id: string }>(
    `insert into national_source_scans (run_id, source_id, attempt, status, started_at)
     values ($1, $2, (select count(*) + 1 from national_source_scans), $3, now() - $4::interval) returning id`,
    [RUN, SOURCE, opts.scanStatus ?? "changed", opts.scanAge ?? "1 hour"],
  )
  const row = await one<{ id: string }>(
    `insert into national_offer_candidates (brand_id, source_id, source_scan_id, offer_key, content_hash,
       candidate_kind, matched_offer_id, extracted)
     values ('b-live', $1, $2, $3, $4, 'changed', 'o-auto', $5::jsonb) returning id`,
    [SOURCE, scan.id, KEY, HASH, JSON.stringify(opts.ext ?? extracted())],
  )
  return row.id
}
const renew = (id: string) => one<{ result: string }>(`select * from national_try_renew_offer($1)`, [id])
const openTasks = async () =>
  (await one<{ n: number }>(`select count(*)::int as n from national_admin_tasks where status = 'open'`)).n

beforeEach(async () => {
  ;({ pg } = await createDatabase(SEED))
  await pg.exec(merchantPages)
  await pg.exec(transcriptions)
  await pg.exec(migration)
  await pg.exec(FIXTURES)
})

describe("finding 1: automatic renewal safeguards", () => {
  it("renews an unchanged promotion from a fresh successful scan", async () => {
    expect((await renew(await candidate())).result).toBe("renewed")
    const o = await one<{ publication_status: string; ends_at: string }>(
      `select publication_status, ends_at from national_offers where id = 'o-auto'`,
    )
    expect(o.publication_status).toBe("published")
    expect(new Date(o.ends_at).getTime()).toBeGreaterThan(Date.now() + 20 * 86_400_000)
  })

  it("never renews for an inactive merchant", async () => {
    const id = await candidate()
    await pg.query(`update national_brands set status = 'draft' where id = 'b-live'`)
    expect((await renew(id)).result).toBe("merchant_inactive")
  })

  it("rejects candidates from stale or failed scans", async () => {
    expect((await renew(await candidate({ scanAge: "3 days" }))).result).toBe("stale_candidate")
    expect((await renew(await candidate({ scanStatus: "failed" }))).result).toBe("stale_candidate")
  })

  it("sends changed redemption details and invalid expiry evidence to review", async () => {
    expect((await renew(await candidate({ ext: extracted({ voucher_code: "NEWCODE" }) }))).result).toBe("needs_review")
    const task = await one<{ detail: { reason: string } }>(`select detail from national_admin_tasks where status = 'open'`)
    expect(task.detail.reason).toBe("redemption_changed")

    await pg.query(`update national_offer_candidates set review_status = 'superseded'`)
    expect((await renew(await candidate({ ext: extracted({ open_ended: true }) }))).result).toBe("needs_review")
    expect((await renew(await candidate({ ext: extracted({ date_conflict: true }) }))).result).toBe("needs_review")
    const latest = await one<{ detail: { reason: string } }>(`select detail from national_admin_tasks where status = 'open'`)
    expect(latest.detail.reason).toBe("expiry_unverified")
  })

  it("does not republish an offer that fails publication requirements", async () => {
    await pg.query(`update national_offers set publication_status = 'paused', lifecycle_paused_reason = 'expired' where id = 'o-auto'`)
    await pg.query(`update national_offers set description = '' where id = 'o-auto'`)
    expect((await renew(await candidate())).result).toBe("needs_review")
    const o = await one<{ publication_status: string }>(`select publication_status from national_offers where id = 'o-auto'`)
    expect(o.publication_status).toBe("paused")
    const task = await one<{ detail: { reason: string } }>(`select detail from national_admin_tasks where status = 'open'`)
    expect(task.detail.reason).toBe("publication_requirements")
  })
})

describe("finding 2: pre-expiry rescans include manual offers", () => {
  it("selects the merchant's active official source for a manual offer due within 48 hours", async () => {
    await pg.query(`update national_offers set ends_at = now() + interval '30 days' where id = 'o-auto'`)
    await pg.query(`update national_offer_sources set last_scan_at = now() - interval '1 day'`)
    expect((await pg.query(`select * from national_sources_due_prescan(20)`)).rows).toEqual([])

    await pg.query(
      `insert into national_offers (id, brand_id, title, publication_status, ends_at)
       values ('o-manual', 'b-live', 'Manual', 'published', now() + interval '20 hours')`,
    )
    const due = (await pg.query<{ source_id: string }>(`select * from national_sources_due_prescan(20)`)).rows
    expect(due.map((r) => r.source_id)).toEqual([SOURCE])

    // A manual offer whose only deadline is a review deadline also qualifies.
    await pg.query(`update national_offers set ends_at = null, review_due_at = now() + interval '30 hours' where id = 'o-manual'`)
    expect((await pg.query(`select * from national_sources_due_prescan(20)`)).rows).toHaveLength(1)
  })
})

describe("finding 3: review confirmation never republishes unsafely", () => {
  async function hideUndatedManualOffer(complete = true) {
    await pg.query(
      `insert into national_offers (id, brand_id, title, deal_label, description, terms, starts_at, redemption_method,
         publication_status)
       values ('o-review', 'b-live', 'Free side', 'Free side', 'A free side.', 'One per order.', now() - interval '1 day',
         'code', 'published')`,
    )
    if (complete) await pg.query(`insert into national_offer_destinations (offer_id, voucher_code) values ('o-review', 'SIDE')`)
    await pg.query(`update national_offers set review_due_at = now() - interval '1 minute' where id = 'o-review'`)
    await pg.query(`select * from national_enforce_offer_deadlines(100)`)
  }
  const status = async () =>
    (await one<{ publication_status: string }>(`select publication_status from national_offers where id = 'o-review'`))
      .publication_status

  it("refuses offers of an archived or inactive merchant", async () => {
    await hideUndatedManualOffer()
    await pg.query(`update national_brands set status = 'archived' where id = 'b-live'`)
    const res = await one<{ result: string }>(`select * from national_confirm_offer_review('o-review', 'admin-1')`)
    expect(res.result).toBe("merchant_inactive")
    expect(await status()).toBe("paused")
  })

  it("revalidates publication requirements before restoring visibility", async () => {
    await hideUndatedManualOffer(false)
    const res = await one<{ result: string }>(`select * from national_confirm_offer_review('o-review', 'admin-1')`)
    expect(res.result).toBe("not_ready")
    expect(await status()).toBe("paused")
  })

  it("restores a complete offer of an active merchant", async () => {
    await hideUndatedManualOffer()
    const res = await one<{ result: string }>(`select * from national_confirm_offer_review('o-review', 'admin-1')`)
    expect(res.result).toBe("renewed")
    expect(await status()).toBe("published")
  })
})

describe("finding 4: renewal resolves outstanding review tasks", () => {
  it("closes the open renewal task after a later successful renewal", async () => {
    expect((await renew(await candidate({ ext: extracted({ voucher_code: "NEWCODE" }) }))).result).toBe("needs_review")
    expect(await openTasks()).toBe(1)

    await pg.query(`update national_offer_candidates set review_status = 'superseded'`)
    expect((await renew(await candidate())).result).toBe("renewed")
    expect(await openTasks()).toBe(0)
    const task = await one<{ resolved_by: string }>(`select resolved_by from national_admin_tasks`)
    expect(task.resolved_by).toBe("system:national-renewal")
  })
})

describe("finding 5: undated offers need administrator approval before first publication", () => {
  beforeEach(async () => {
    await pg.query(
      `insert into national_offers (id, brand_id, title, publication_status, origin, source_id, offer_key)
       values ('o-undated-auto', 'b-live', 'Undated', 'draft', 'automation', '${SOURCE}', '${"c".repeat(64)}')`,
    )
  })

  it("blocks automatic publication of a never-published undated offer", async () => {
    await expect(
      pg.transaction(async (tx) => {
        await tx.query(`select set_config('national.automation_actor', 'on', true)`)
        await tx.query(`update national_offers set publication_status = 'published' where id = 'o-undated-auto'`)
      }),
    ).rejects.toThrow(/undated_requires_approval/)
  })

  it("allows it with explicit administrator approval", async () => {
    await pg.transaction(async (tx) => {
      await tx.query(`select set_config('national.automation_actor', 'on', true)`)
      await tx.query(`select set_config('national.admin_approval', 'on', true)`)
      await tx.query(`update national_offers set publication_status = 'published' where id = 'o-undated-auto'`)
    })
    const o = await one<{ publication_status: string; review_due_at: string | null }>(
      `select publication_status, review_due_at from national_offers where id = 'o-undated-auto'`,
    )
    expect(o.publication_status).toBe("published")
    expect(o.review_due_at).not.toBeNull()
  })
})

describe("finding 6: verification script covers indexes and permissions", () => {
  it("checks the analytics unique index and role permissions, and all pass", async () => {
    const rows = ((await pg.exec(verify)) as unknown as { rows: { check_name: string; ok: boolean | null }[] }[]).flatMap(
      (r) => r.rows,
    )
    const names = rows.map((r) => r.check_name)
    expect(names).toContain("unique index national_offer_events_event_key_key exists")
    expect(names).toContain("anon cannot execute public.national_delete_brand(text, text, text)")
    expect(names).toContain("authenticated cannot execute public.national_try_renew_offer(uuid)")
    expect(names).toContain("service_role can execute public.national_confirm_offer_review(text, text)")
    expect(names).toContain("admin tasks are not readable by authenticated")
    expect(rows.filter((r) => r.ok === false)).toEqual([])
  })

  it("reports a failure when a public role is granted execute", async () => {
    await pg.query(`grant execute on function public.national_try_renew_offer(uuid) to authenticated`)
    const rows = ((await pg.exec(verify)) as unknown as { rows: { check_name: string; ok: boolean | null }[] }[]).flatMap(
      (r) => r.rows,
    )
    expect(rows.filter((r) => r.ok === false).map((r) => r.check_name)).toEqual([
      "authenticated cannot execute public.national_try_renew_offer(uuid)",
    ])
  })
})
