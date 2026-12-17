import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { PGlite } from "@electric-sql/pglite"
import { beforeEach, describe, expect, it } from "vitest"
import { createDatabase } from "./support/pg-harness"

const supabaseDir = join(__dirname, "..", "..", "supabase")
const read = (path: string) => readFileSync(join(supabaseDir, path), "utf8")

const prerequisites = [
  "migrations/20261213120000_national_merchant_pages.sql",
  "migrations/20261214120000_national_image_transcriptions.sql",
  "migrations/20261215120000_national_merchant_management.sql",
].map(read)
const migration = read("migrations/20261220120000_national_lifecycle_stale_verification.sql")
const rollback = read("scripts/20261220120000_national_lifecycle_stale_verification_rollback.sql")
const verify = read("scripts/20261220120000_national_lifecycle_stale_verification_verify.sql")

const S_TOBY = "11111111-1111-4111-8111-111111111111"
const S_ZIZZI = "22222222-2222-4222-8222-222222222222"
const S_NEW = "33333333-3333-4333-8333-333333333333"
const KEY_TOBY = "a".repeat(64)
const KEY_ZIZZI = "b".repeat(64)
const KEY_NEW = "c".repeat(64)

// The harness's base events table is a bare id; production has these columns before 20261213 runs.
const SEED = `
  alter table public.national_offer_events add column event_type text, add column offer_id text, add column user_id text,
    add column event_key text, add column occurred_at timestamptz not null default now();
  insert into national_brands (id, name, slug, status, logo_url) values
    ('b-toby', 'Toby Carvery', 'toby-carvery', 'active', 'https://cdn.example.com/toby.png'),
    ('b-zizzi', 'Zizzi', 'zizzi', 'active', 'https://cdn.example.com/zizzi.png'),
    ('b-new', 'New Merchant', 'new-merchant', 'active', 'https://cdn.example.com/new.png');
`
// Sources are created by the automation migrations, so they are seeded after the harness applies them.
const SOURCES = `
  insert into national_offer_sources (id, brand_id, url, allowed_host, source_type, status, permission_verified,
    terms_verified, verified_at, verified_by, created_by, updated_by, scan_frequency_hours, next_scan_at) values
    ('${S_TOBY}', 'b-toby', 'https://www.tobycarvery.co.uk/offers', 'www.tobycarvery.co.uk', 'official_page', 'active',
     true, true, now(), 'admin-1', 'admin-1', 'admin-1', 24, now() + interval '20 hours'),
    ('${S_ZIZZI}', 'b-zizzi', 'https://www.zizzi.co.uk/offers', 'www.zizzi.co.uk', 'official_page', 'active',
     true, true, now(), 'admin-1', 'admin-1', 'admin-1', 24, now() + interval '20 hours'),
    ('${S_NEW}', 'b-new', 'https://www.newmerchant.example/offers', 'www.newmerchant.example', 'official_page', 'active',
     true, true, now(), 'admin-1', 'admin-1', 'admin-1', 24, now() + interval '20 hours');
`

let pg: PGlite
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await pg.query<T>(sql, params)).rows[0]
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await pg.query<T>(sql, params)).rows
type OfferState = {
  publication_status: string
  lifecycle_paused_reason: string | null
  last_verified_at: string | null
  ends_at: string | null
  review_due_at: string | null
  lifecycle_missing_checks: number
}
const offer = (id: string) =>
  one<OfferState>(
    `select publication_status, lifecycle_paused_reason, last_verified_at, ends_at, review_due_at, lifecycle_missing_checks
     from national_offers where id = $1`,
    [id],
  )
const openTasks = (offerId: string) =>
  rows<{ id: string }>(
    `select id from national_admin_tasks where kind = 'verification_review' and status = 'open' and offer_id = $1`,
    [offerId],
  )
const sweep = () => rows<{ offer_id: string }>(`select * from national_automation_pause_unverified(200)`)

async function seedOffer(id: string, brand: string, source: string, key: string, endsAt: string | null, verifiedDaysAgo: number) {
  await pg.query(
    `insert into national_offers (id, brand_id, title, deal_label, description, terms, starts_at, ends_at,
       redemption_method, publication_status, origin, source_id, offer_key, last_verified_at, created_at)
     values ($1, $2, $1, 'Kids eat free', 'A national offer.', 'Terms apply.', now() - interval '30 days',
       ${endsAt ?? "null"}, 'code', 'draft', 'automation', $3, $4,
       now() - make_interval(days => $5), now() - interval '30 days')`,
    [id, brand, source, key, verifiedDaysAgo],
  )
  await pg.query(`insert into national_offer_destinations (offer_id, voucher_code) values ($1, 'SAVE')`, [id])
  await pg.query(`update national_offers set publication_status = 'published', updated_by = 'admin-1' where id = $1`, [id])
}

let runCounter = 0
async function completeCheck(source: string, keys: string[], opts: { mode?: string; complete?: boolean } = {}) {
  const run = `00000000-0000-4000-8000-${String(++runCounter).padStart(12, "0")}`
  await pg.query(
    `insert into national_scan_runs (id, trigger_type, lease_owner, lease_expires_at) values ($1, 'manual', 'w', now() + interval '10 minutes')`,
    [run],
  )
  await pg.query(
    `update national_offer_sources set lease_run_id = $1, lease_expires_at = now() + interval '10 minutes' where id = $2`,
    [run, source],
  )
  const result = await rows<{ offer_id: string; action: string }>(
    `select * from national_automation_record_check($1, 'w', $2, $3, $4, $5::text[])`,
    [run, source, opts.mode ?? "extracted", opts.complete ?? true, keys],
  )
  await pg.query(`update national_offer_sources set lease_run_id = null, lease_expires_at = null where id = $1`, [source])
  await pg.query(`update national_scan_runs set status = 'completed', finished_at = now() where id = $1`, [run])
  return result
}

beforeEach(async () => {
  ;({ pg } = await createDatabase(SEED))
  await pg.exec(SOURCES)
  for (const sql of prerequisites) await pg.exec(sql)
  await pg.exec(migration)
  await pg.query(
    `update national_automation_settings set auto_expiry_enabled = true where id = '00000000-0000-0000-0000-000000000001'`,
  )
  // Toby Carvery: confirmed expiry in 14 days, last verified by a scan five days ago.
  await seedOffer("o-toby", "b-toby", S_TOBY, KEY_TOBY, "now() + interval '14 days'", 5)
  // Zizzi: no expiry, so a 7-day review deadline; last verified four days ago.
  await seedOffer("o-zizzi", "b-zizzi", S_ZIZZI, KEY_ZIZZI, null, 4)
})

describe("stale verification no longer pauses administrator-confirmed offers", () => {
  it("Toby Carvery: republished after the old 72-hour pause stays live through the next sweep", async () => {
    // State left by the former rule, then the administrator republished it this morning.
    await pg.query(
      `update national_offers set publication_status = 'paused', lifecycle_paused_reason = 'unverified' where id = 'o-toby'`,
    )
    await pg.query(`update national_offers set publication_status = 'published', updated_by = 'admin-1' where id = 'o-toby'`)
    const before = await offer("o-toby")

    const flagged = await sweep()

    const after = await offer("o-toby")
    expect(after.publication_status).toBe("published")
    expect(after.lifecycle_paused_reason).toBeNull()
    expect(after.last_verified_at).toEqual(before.last_verified_at)
    expect(after.ends_at).toEqual(before.ends_at)
    expect(flagged.map((r) => r.offer_id)).toContain("o-toby")
    expect(await openTasks("o-toby")).toHaveLength(1)
    const source = await one<{ due: boolean }>(`select next_scan_at <= now() as due from national_offer_sources where id = $1`, [S_TOBY])
    expect(source.due).toBe(true)
    const audit = await one<{ n: number }>(
      `select count(*)::int as n from national_admin_audit_logs where action = 'automation.offer_verification_stale' and entity_id = 'o-toby'`,
    )
    expect(audit.n).toBe(1)
  })

  it("Zizzi: an administrator-confirmed review deadline is honoured, not overridden by the stale timestamp", async () => {
    const confirmed = await one<{ review_due_at: string }>(
      `select (national_confirm_offer_review('o-zizzi', 'admin-1')).review_due_at`,
    ).catch(async () => {
      // Older signature: fall back to reading the offer after the call.
      await pg.query(`select national_confirm_offer_review('o-zizzi', 'admin-1')`)
      return offer("o-zizzi")
    })
    const before = await offer("o-zizzi")
    expect(new Date(before.review_due_at!).getTime()).toBeGreaterThan(Date.now())
    expect(confirmed.review_due_at).toBeTruthy()

    await sweep()
    await pg.query(`select * from national_enforce_offer_deadlines(200)`)
    await pg.query(`select * from national_automation_expire_offers(200)`)

    const after = await offer("o-zizzi")
    expect(after.publication_status).toBe("published")
    expect(after.review_due_at).toEqual(before.review_due_at)
    expect(after.last_verified_at).toEqual(before.last_verified_at)
    expect(await openTasks("o-zizzi")).toHaveLength(1)
  })

  it("raises one task per staleness episode and closes it when a complete scan verifies the offer", async () => {
    await sweep()
    await sweep()
    expect(await openTasks("o-toby")).toHaveLength(1)

    await completeCheck(S_TOBY, [KEY_TOBY])
    await pg.query(`update national_offers set last_verified_at = now() where id = 'o-toby'`) // set by the scan pipeline
    await sweep()
    expect(await openTasks("o-toby")).toHaveLength(0)
    expect((await offer("o-toby")).publication_status).toBe("published")
  })
})

describe("automatic hiding still applies", () => {
  it("hides on confirmed expiry and on a missed review deadline, and does not flag those offers", async () => {
    await pg.query(`update national_offers set ends_at = now() - interval '1 minute' where id = 'o-toby'`)
    await pg.query(`update national_offers set review_due_at = now() - interval '1 minute' where id = 'o-zizzi'`)

    const flagged = await sweep()
    expect(flagged).toEqual([])

    await pg.query(`select * from national_enforce_offer_deadlines(200)`)
    expect(await offer("o-toby")).toMatchObject({ publication_status: "paused", lifecycle_paused_reason: "expired" })
    expect(await offer("o-zizzi")).toMatchObject({ publication_status: "paused", lifecycle_paused_reason: "review_overdue" })
  })

  it("hides a confirmed withdrawal only after two consecutive complete checks", async () => {
    await completeCheck(S_TOBY, [])
    expect(await offer("o-toby")).toMatchObject({ publication_status: "published", lifecycle_missing_checks: 1 })
    await completeCheck(S_TOBY, [])
    expect(await offer("o-toby")).toMatchObject({ publication_status: "paused", lifecycle_paused_reason: "withdrawn" })
  })

  it("never counts failed, incomplete or unchanged checks as a withdrawal", async () => {
    for (let i = 0; i < 3; i++) {
      await completeCheck(S_TOBY, [], { complete: false })
      await completeCheck(S_TOBY, [], { mode: "unchanged" })
    }
    expect(await offer("o-toby")).toMatchObject({ publication_status: "published", lifecycle_missing_checks: 0 })
  })
})

describe("scanning a new merchant", () => {
  it("cannot change another merchant's offers", async () => {
    const before = [await offer("o-toby"), await offer("o-zizzi")]
    await completeCheck(S_NEW, [KEY_NEW])
    await completeCheck(S_NEW, [])
    expect([await offer("o-toby"), await offer("o-zizzi")]).toEqual(before)
  })

  it("the scan pipeline runs store-wide sweeps only on scheduled runs", () => {
    const source = readFileSync(join(__dirname, "..", "..", "lib", "national", "automation", "discovery.ts"), "utf8")
    expect(source).toMatch(/lifecycleMonitoring && options\.trigger === "scheduled"/)
    expect(source).toContain(`"national_automation_flag_unverified"`)
    expect(source).not.toContain(`"national_automation_pause_unverified"`)
  })
})

describe("migration scripts", () => {
  type CheckRow = { section: string; check_name: string; ok: boolean | null }
  const runVerify = async () => ((await pg.exec(verify)) as unknown as { rows: CheckRow[] }[]).flatMap((r) => r.rows)

  it("verifies, rolls back to the former behaviour, and reapplies cleanly", async () => {
    const installed = await runVerify()
    expect(installed.filter((r) => r.ok === false)).toEqual([])
    expect(installed.filter((r) => r.ok === true).length).toBeGreaterThanOrEqual(6)

    await sweep()
    await pg.exec(rollback)
    expect(await one(`select to_regprocedure('public.national_automation_flag_unverified(integer)') as fn`)).toEqual({ fn: null })
    expect((await one<{ n: number }>(`select count(*)::int as n from national_admin_tasks where kind = 'verification_review'`)).n).toBe(0)
    // Rolled back: the former rule pauses the stale, administrator-confirmed offer again.
    await sweep()
    expect(await offer("o-toby")).toMatchObject({ publication_status: "paused", lifecycle_paused_reason: "unverified" })

    await pg.exec(migration)
    expect((await runVerify()).filter((r) => r.ok === false)).toEqual([])
  })
})
