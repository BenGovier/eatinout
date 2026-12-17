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
const rollback = read("scripts/20261215120000_national_merchant_management_rollback.sql")
const verify = read("scripts/20261215120000_national_merchant_management_verify.sql")

// The harness's base events table is a bare id; production has these columns before 20261213 runs.
const SEED = `
  alter table public.national_offer_events add column event_type text, add column offer_id text, add column user_id text,
    add column event_key text, add column occurred_at timestamptz not null default now();
  insert into national_brands (id, name, slug, status) values
    ('b-live', 'Live Brand', 'live-brand', 'active'),
    ('b-clean', 'Clean Brand', 'clean-brand', 'active'),
    ('b-claimed', 'Claimed Brand', 'claimed-brand', 'active');
  insert into national_offers (id, brand_id, title, publication_status, ends_at) values
    ('o-dated', 'b-live', 'Dated', 'draft', now() + interval '30 days'),
    ('o-undated', 'b-live', 'Undated', 'draft', null),
    ('o-clean-draft', 'b-clean', 'Draft only', 'draft', null),
    ('o-claimed', 'b-claimed', 'Claimed offer', 'draft', null);
  insert into national_offer_claims (user_id, offer_id) values ('u1', 'o-claimed');
`

type CheckRow = { section: string; check_name: string; ok: boolean | null }

let pg: PGlite
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await pg.query<T>(sql, params)).rows[0]
const offer = (id: string) =>
  one<{ publication_status: string; review_due_at: string | null; expiry_source: string | null; lifecycle_paused_reason: string | null }>(
    `select publication_status, review_due_at, expiry_source, lifecycle_paused_reason from national_offers where id = $1`,
    [id],
  )
const hoursUntil = (iso: string | null) => (iso ? (new Date(iso).getTime() - Date.now()) / 3_600_000 : NaN)

beforeEach(async () => {
  ;({ pg } = await createDatabase(SEED))
  await pg.exec(merchantPages)
  await pg.exec(transcriptions)
  await pg.exec(migration)
})

describe("Stage 1 migration scripts", () => {
  it("verifies, rolls back only its own objects, and reapplies cleanly", async () => {
    const runVerify = async () =>
      ((await pg.exec(verify)) as unknown as { rows: CheckRow[] }[]).flatMap((r) => r.rows)

    const installed = await runVerify()
    expect(installed.length).toBeGreaterThan(25)
    expect(installed.filter((row) => row.ok === false)).toEqual([])

    await pg.query(`update national_offers set publication_status = 'published' where id = 'o-undated'`)
    await pg.query(`update national_offers set review_due_at = now() - interval '1 hour' where id = 'o-undated'`)
    await pg.query(`select * from national_enforce_offer_deadlines(100)`)
    expect((await offer("o-undated")).lifecycle_paused_reason).toBe("review_overdue")

    await pg.exec(rollback)
    const leftovers = await one<{ n: number }>(
      `select count(*)::int as n from pg_proc where proname in ('national_approve_and_publish_candidate',
         'national_confirm_offer_review', 'national_enforce_offer_deadlines', 'national_try_renew_offer',
         'national_sources_due_prescan', 'national_delete_brand', 'national_brand_deletion_blockers',
         'national_offers_enforce_expiry', 'national_brands_on_archive', 'national_offer_publication_problems')`,
    )
    expect(leftovers.n).toBe(0)
    expect((await one<{ gone: boolean }>(`select to_regclass('public.national_admin_tasks') is null as gone`)).gone).toBe(true)
    const cols = await one<{ n: number }>(
      `select count(*)::int as n from information_schema.columns
       where table_schema = 'public' and column_name in ('review_due_at', 'expiry_source', 'visual_summary')`,
    )
    expect(cols.n).toBe(0)
    // The paused offer stays hidden; only its Stage 1 reason is cleared.
    const rolledBack = await one<{ publication_status: string; lifecycle_paused_reason: string | null }>(
      `select publication_status, lifecycle_paused_reason from national_offers where id = 'o-undated'`,
    )
    expect(rolledBack).toEqual({ publication_status: "paused", lifecycle_paused_reason: null })
    // The earlier lifecycle trigger function is restored, not dropped.
    expect((await one<{ n: number }>(`select count(*)::int as n from pg_proc where proname = 'national_offers_clear_lifecycle_reason'`)).n).toBe(1)

    await pg.exec(migration)
    expect((await runVerify()).filter((row) => row.ok === false)).toEqual([])
  })
})

describe("mandatory expiry", () => {
  it("labels a confirmed expiry and gives an undated offer a 7-day review deadline on publication", async () => {
    await pg.query(`update national_offers set publication_status = 'published' where id in ('o-dated', 'o-undated')`)
    const dated = await offer("o-dated")
    expect(dated.expiry_source).toBe("confirmed")
    expect(dated.review_due_at).toBeNull()
    const undated = await offer("o-undated")
    expect(undated.expiry_source).toBe("review_deadline")
    expect(hoursUntil(undated.review_due_at)).toBeGreaterThan(167)
    expect(hoursUntil(undated.review_due_at)).toBeLessThanOrEqual(168)
  })

  it("refuses to publish an offer whose expiry has passed", async () => {
    await pg.query(`update national_offers set ends_at = now() - interval '1 day' where id = 'o-dated'`)
    await expect(pg.query(`update national_offers set publication_status = 'published' where id = 'o-dated'`)).rejects.toThrow(
      /offer_expired/,
    )
  })

  it("hides offers past their expiry or review deadline and never resumes them", async () => {
    await pg.query(`update national_offers set publication_status = 'published' where id in ('o-dated', 'o-undated')`)
    await pg.query(`update national_offers set ends_at = now() - interval '1 minute' where id = 'o-dated'`)
    await pg.query(`update national_offers set review_due_at = now() - interval '1 minute' where id = 'o-undated'`)
    const hidden = (await pg.query<{ offer_id: string; reason: string }>(`select * from national_enforce_offer_deadlines(100)`)).rows
    expect(hidden.sort((a, b) => a.offer_id.localeCompare(b.offer_id))).toEqual([
      { offer_id: "o-dated", reason: "expired" },
      { offer_id: "o-undated", reason: "review_overdue" },
    ])
    expect((await offer("o-dated")).publication_status).toBe("paused")
    expect((await pg.query(`select * from national_enforce_offer_deadlines(100)`)).rows).toEqual([])
    const audit = await one<{ n: number }>(`select count(*)::int as n from national_admin_audit_logs where action = 'lifecycle.offer_hidden'`)
    expect(audit.n).toBe(2)
  })
})

describe("one-click review confirmation", () => {
  it("extends the deadline by 7 days and re-shows an offer hidden only for a missed review", async () => {
    // Restoring visibility revalidates publication requirements, so the fixture must be complete.
    await pg.query(
      `update national_brands set status = 'active', logo_url = 'https://cdn.example.com/logo.png'
       where id = (select brand_id from national_offers where id = 'o-undated')`,
    )
    await pg.query(
      `update national_offers set title = coalesce(nullif(title, ''), 'Offer'), deal_label = '20% off',
         description = 'A description.', terms = 'Some terms.', starts_at = now() - interval '1 day',
         redemption_method = 'code' where id = 'o-undated'`,
    )
    await pg.query(
      `insert into national_offer_destinations (offer_id, voucher_code) values ('o-undated', 'SAVE20')
       on conflict (offer_id) do update set voucher_code = excluded.voucher_code`,
    )
    await pg.query(`update national_offers set publication_status = 'published' where id = 'o-undated'`)
    await pg.query(`update national_offers set review_due_at = now() - interval '1 minute' where id = 'o-undated'`)
    await pg.query(`select * from national_enforce_offer_deadlines(100)`)

    const confirmed = await one<{ result: string; publication_status: string; review_due_at: string }>(
      `select * from national_confirm_offer_review('o-undated', 'admin-1')`,
    )
    expect(confirmed.result).toBe("renewed")
    expect(confirmed.publication_status).toBe("published")
    expect(hoursUntil(confirmed.review_due_at)).toBeGreaterThan(167)
    const after = await offer("o-undated")
    expect(after.publication_status).toBe("published")
    expect(after.lifecycle_paused_reason).toBeNull()
  })

  it("does not override a confirmed expiry and requires an admin id", async () => {
    expect((await one<{ result: string }>(`select * from national_confirm_offer_review('o-dated', 'admin-1')`)).result).toBe(
      "has_confirmed_expiry",
    )
    expect((await one<{ result: string }>(`select * from national_confirm_offer_review('missing', 'admin-1')`)).result).toBe(
      "not_found",
    )
    await expect(pg.query(`select * from national_confirm_offer_review('o-undated', '')`)).rejects.toThrow(/p_admin_id/)
  })

  it("does not re-show an offer paused for another reason", async () => {
    await pg.query(`update national_offers set publication_status = 'published' where id = 'o-undated'`)
    await pg.query(`update national_offers set publication_status = 'paused' where id = 'o-undated'`)
    const confirmed = await one<{ publication_status: string }>(`select * from national_confirm_offer_review('o-undated', 'admin-1')`)
    expect(confirmed.publication_status).toBe("paused")
  })
})

describe("archive and safe deletion", () => {
  it("archiving a merchant hides its published offers", async () => {
    await pg.query(`update national_offers set publication_status = 'published' where id = 'o-dated'`)
    await pg.query(`update national_brands set status = 'archived' where id = 'b-live'`)
    expect((await offer("o-dated")).publication_status).toBe("paused")
  })

  it("deletes a merchant with no history only when the name is confirmed", async () => {
    expect((await one<{ result: string }>(`select * from national_delete_brand('b-clean', 'admin-1', 'wrong')`)).result).toBe(
      "confirmation_mismatch",
    )
    expect((await one<{ result: string }>(`select * from national_delete_brand('b-clean', 'admin-1', 'Clean Brand')`)).result).toBe(
      "deleted",
    )
    expect((await one<{ n: number }>(`select count(*)::int as n from national_brands where id = 'b-clean'`)).n).toBe(0)
    expect((await one<{ n: number }>(`select count(*)::int as n from national_offers where brand_id = 'b-clean'`)).n).toBe(0)
    expect(
      (await one<{ n: number }>(`select count(*)::int as n from national_admin_audit_logs where action = 'brand.deleted'`)).n,
    ).toBe(1)
  })

  it("refuses to delete a merchant with claims, tracking events or publication history", async () => {
    const claimed = await one<{ result: string; blockers: Record<string, number> }>(
      `select * from national_delete_brand('b-claimed', 'admin-1', 'Claimed Brand')`,
    )
    expect(claimed.result).toBe("has_history")
    expect(claimed.blockers.claims).toBe(1)

    await pg.query(`update national_offers set publication_status = 'published' where id = 'o-dated'`)
    const live = await one<{ result: string; blockers: Record<string, number> }>(
      `select * from national_delete_brand('b-live', 'admin-1', 'Live Brand')`,
    )
    expect(live.result).toBe("has_history")
    expect(live.blockers.published_offers).toBeGreaterThan(0)

    await pg.query(`insert into national_offer_events (event_type, brand_id) values ('merchant_view', 'b-clean')`)
    const viewed = await one<{ result: string; blockers: Record<string, number> }>(
      `select * from national_delete_brand('b-clean', 'admin-1', 'Clean Brand')`,
    )
    expect(viewed.result).toBe("has_history")
    expect(viewed.blockers.events).toBe(1)
    expect((await one<{ n: number }>(`select count(*)::int as n from national_brands where id = 'b-clean'`)).n).toBe(1)
  })
})

describe("tracking constraints", () => {
  it("accepts the merchant events and enforces their attribution", async () => {
    for (const type of ["merchant_view", "offer_click", "registration_started", "registration_completed", "offer_claim"]) {
      await pg.query(`insert into national_offer_events (event_type, brand_id, offer_id) values ($1, 'b-live', 'o-dated')`, [type])
    }
    await expect(pg.query(`insert into national_offer_events (event_type) values ('merchant_view')`)).rejects.toThrow(
      /attribution_check/,
    )
    await expect(
      pg.query(`insert into national_offer_events (event_type, brand_id) values ('offer_claim', 'b-live')`),
    ).rejects.toThrow(/attribution_check/)
    await expect(pg.query(`insert into national_offer_events (event_type) values ('made_up')`)).rejects.toThrow(/event_type_check/)
  })

  it("rejects a second event with the same de-duplication key", async () => {
    await pg.query(`insert into national_offer_events (event_type, brand_id, event_key) values ('merchant_view', 'b-live', 'k1')`)
    await expect(
      pg.query(`insert into national_offer_events (event_type, brand_id, event_key) values ('merchant_view', 'b-live', 'k1')`),
    ).rejects.toThrow(/duplicate key/)
  })
})

describe("access control", () => {
  it("does not let anon or authenticated users call Stage 1 functions", async () => {
    const rows = (
      await pg.query<{ fn: string; anon: boolean; auth: boolean }>(
        `select p.oid::regprocedure::text as fn,
                has_function_privilege('anon', p.oid, 'execute') as anon,
                has_function_privilege('authenticated', p.oid, 'execute') as auth
         from pg_proc p
         where p.proname in ('national_approve_and_publish_candidate', 'national_confirm_offer_review',
           'national_enforce_offer_deadlines', 'national_try_renew_offer', 'national_sources_due_prescan',
           'national_delete_brand', 'national_brand_deletion_blockers', 'national_offer_publication_problems')`,
      )
    ).rows
    expect(rows).toHaveLength(8)
    expect(rows.filter((r) => r.anon || r.auth)).toEqual([])
  })
})
