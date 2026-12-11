import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { PGlite } from "@electric-sql/pglite"
import { beforeEach, describe, expect, it } from "vitest"
import { createDatabase } from "./support/pg-harness"
import {
  classificationHash,
  classificationInput,
  dealTypesFromText,
  mergeClassification,
  parseClassification,
  priceBandsFromText,
} from "@/lib/national/classification/classifier"
import { TAXONOMY } from "@/lib/national/classification/taxonomy"

const supabaseDir = join(__dirname, "..", "..", "supabase")
const read = (path: string) => readFileSync(join(supabaseDir, path), "utf8")

const prior = [
  "migrations/20261213120000_national_merchant_pages.sql",
  "migrations/20261214120000_national_image_transcriptions.sql",
  "migrations/20261215120000_national_merchant_management.sql",
].map(read)
const migration = read("migrations/20261216120000_national_offer_classification.sql")
const rollback = read("scripts/20261216120000_national_offer_classification_rollback.sql")
const verify = read("scripts/20261216120000_national_offer_classification_verify.sql")

// public.tags predates the repo's migrations; this mirrors its production shape, with existing local tags.
const SEED = `
  alter table public.national_offer_events add column event_type text, add column offer_id text, add column user_id text,
    add column event_key text, add column occurred_at timestamptz not null default now();
  create table public.tags (id uuid primary key default gen_random_uuid(), name text not null, slug text unique,
    is_active boolean default true, created_at timestamptz default now());
  grant all on public.tags to service_role;
  insert into public.tags (name, slug) values ('Pizza', 'pizza'), ('Family', 'family-friendly'), ('Lunch Deals', 'lunch'),
    ('Sushi', 'sushi');
  insert into national_brands (id, name, slug, status) values ('b1', 'Pizza Place', 'pizza-place', 'active');
`

type CheckRow = { section: string; check_name: string; ok: boolean | null }

let pg: PGlite
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await rows<T>(sql, params))[0]
const queueRow = (id: string) =>
  one<{ status: string; attempts: number; admin_locked: boolean }>(
    `select status, attempts, admin_locked from national_offer_classifications where offer_id = $1`,
    [id],
  )
const tagId = async (key: string) => (await one<{ id: string }>(`select id::text from tags where taxonomy_key = $1`, [key]))!.id
const offerTags = async (id: string) =>
  (
    await rows<{ taxonomy_key: string; source: string }>(
      `select t.taxonomy_key, ot.source from national_offer_tags ot join tags t on t.id = ot.tag_id
       where ot.offer_id = $1 order by 1`,
      [id],
    )
  ).map((r) => `${r.taxonomy_key}:${r.source}`)
const claim = async (owner = "worker-0001") =>
  (await rows<{ claimed_offer_id: string }>(`select * from national_claim_offer_classifications($1, 10, 300)`, [owner])).map(
    (r) => r.claimed_offer_id,
  )
const runVerify = async () => ((await pg.exec(verify)) as unknown as { rows: CheckRow[] }[]).flatMap((r) => r.rows)

beforeEach(async () => {
  ;({ pg } = await createDatabase(SEED))
  for (const sql of prior) await pg.exec(sql)
  await pg.query(`insert into national_offers (id, brand_id, title, deal_label) values ('o-old', 'b1', 'Existing offer', '25% off')`)
  await pg.exec(migration)
})

describe("deal type rules", () => {
  it("reads the saving type from the offer's own wording", () => {
    expect(dealTypesFromText("25% off your bill", "")).toEqual(["percentage-off"])
    expect(dealTypesFromText("Two courses for £15", "")).toEqual(expect.arrayContaining(["fixed-price", "set-menu"]))
    expect(dealTypesFromText("2 for 1 burgers", "")).toEqual(["multi-buy"])
    expect(dealTypesFromText("Kids eat free every weekday", "")).toEqual(["kids-eat-free"])
    expect(dealTypesFromText("Free dessert with any main", "")).toEqual(["free-item"])
    expect(dealTypesFromText("£5 off when you spend £25", "")).toContain("money-off")
    expect(dealTypesFromText("Free delivery", "")).toEqual([])
  })

  it("lets rules override the AI deal type but keeps AI food and occasion inference", () => {
    const input = classificationInput({ title: "50% off pizzas", deal_label: "" }, { name: "Pizza Place" })
    const merged = mergeClassification({ food: ["pizza", "italian"], deal: ["free-item"], occasion: ["family"] }, input)
    expect(merged).toEqual({ food: ["pizza", "italian"], deal: ["percentage-off"], occasion: ["family"], price: [] })
    const vague = classificationInput({ title: "Exclusive member treat" }, { name: "Pizza Place" })
    expect(mergeClassification({ food: ["pizza"], deal: ["free-item"], occasion: [] }, vague).deal).toEqual(["free-item"])
  })
})

describe("price bands", () => {
  const bands = (title: string, extra: { description?: string; terms?: string } = {}) =>
    priceBandsFromText(classificationInput({ title, deal_label: "", ...extra }, { name: "Place" }))

  it("assigns bands only from prices stated in the offer", () => {
    expect(bands("Burger and fries for £8.95")).toEqual(["price-10-or-less", "price-20-or-less"])
    expect(bands("Two courses for £15")).toEqual(["price-20-or-less"])
    expect(bands("Steak night £24.50")).toEqual([])
    expect(bands("50% off all mains")).toEqual([])
    expect(bands("Delicious burgers")).toEqual([])
  })

  it("divides multi-person deals per person", () => {
    expect(bands("2 for £18 on pizzas")).toEqual(["price-10-or-less", "price-20-or-less"])
    expect(bands("Dinner for two for £35")).toEqual(["price-20-or-less"])
  })

  it("accounts for minimum spend and unpriced required purchases", () => {
    expect(bands("Pizza for £5", { terms: "Minimum spend £25 per person" })).toEqual([])
    expect(bands("£5 off when you spend £25")).toEqual(["price-20-or-less"])
    expect(bands("£5 off when you spend £30")).toEqual([])
    expect(bands("Kids meal £1 with every adult main")).toEqual([])
  })
})

describe("AI output parsing", () => {
  it("keeps only allowed keys in the right group, de-duplicated and capped", () => {
    const parsed = parseClassification(
      JSON.stringify({
        food: ["pizza", "pizza", "lunch", "sushi", "italian", "burgers", "chicken", "asian"],
        deal: ["percentage-off", "made-up"],
        occasion: ["family", 7],
      }),
    )
    expect(parsed).toEqual({ food: ["pizza", "italian", "burgers", "chicken"], deal: ["percentage-off"], occasion: ["family"] })
    expect(parseClassification("not json")).toBeNull()
    expect(parseClassification("[]")).toBeNull()
    expect(parseClassification(null)).toBeNull()
  })

  it("changes the hash only when classifier input changes", () => {
    const a = classificationInput({ title: "25% off", description: "Mains" }, { name: "Pizza Place" })
    const b = classificationInput({ title: "25%  off ", description: "Mains" }, { name: "Pizza Place" })
    expect(classificationHash(a)).toBe(classificationHash(b))
    expect(classificationHash(a)).not.toBe(classificationHash({ ...a, title: "30% off" }))
    expect(classificationHash(a)).toMatch(/^[a-f0-9]{64}$/)
  })
})

describe("classification migration", () => {
  it("reuses matching existing tags and creates only the missing taxonomy entries", async () => {
    const pizza = await one<{ name: string; taxonomy_created: boolean }>(`select name, taxonomy_created from tags where slug = 'pizza'`)
    expect(pizza).toEqual({ name: "Pizza", taxonomy_created: false })
    const lunch = await one<{ taxonomy_key: string }>(`select taxonomy_key from tags where slug = 'lunch'`)
    expect(lunch?.taxonomy_key).toBe("lunch")
    expect((await one<{ taxonomy_key: string | null }>(`select taxonomy_key from tags where slug = 'sushi'`))?.taxonomy_key).toBeNull()

    const counts = await one<{ total: number; created: number }>(
      `select count(*)::int as total, count(*) filter (where taxonomy_created)::int as created from tags where taxonomy_key is not null`,
    )
    // Pizza (slug), Lunch Deals (slug 'lunch') and Family (name) are reused; the rest are created.
    expect(counts).toEqual({ total: TAXONOMY.length, created: TAXONOMY.length - 3 })
    // The 'family' taxonomy slug clashes with nothing; the existing 'Family' tag is reused by name.
    expect((await one<{ slug: string }>(`select slug from tags where taxonomy_key = 'family'`))?.slug).toBe("family-friendly")
    expect((await one<{ n: number }>(`select count(*)::int as n from tags where taxonomy_key = 'family'`))?.n).toBe(1)
  })

  it("queues new and materially changed offers, but not unrelated edits", async () => {
    await pg.query(`insert into national_offers (id, brand_id, title) values ('o-new', 'b1', 'New offer')`)
    expect(await queueRow("o-new")).toEqual({ status: "pending", attempts: 0, admin_locked: false })

    expect(await claim()).toEqual(expect.arrayContaining(["o-new"]))
    await pg.query(`select national_complete_offer_classification('o-new', 'worker-0001', $1, $2, 'v1')`, [
      [await tagId("pizza")],
      "a".repeat(64),
    ])
    expect((await queueRow("o-new"))?.status).toBe("classified")
    expect(await offerTags("o-new")).toEqual(["pizza:ai"])

    await pg.query(`update national_offers set ends_at = now() + interval '9 days', publication_status = 'published' where id = 'o-new'`)
    expect((await queueRow("o-new"))?.status).toBe("classified")

    await pg.query(`update national_offers set description = 'Now with pasta' where id = 'o-new'`)
    expect((await queueRow("o-new"))?.status).toBe("pending")
    expect(await offerTags("o-new")).toEqual(["pizza:ai"])
  })

  it("protects administrator corrections from later AI runs and material changes", async () => {
    await pg.query(`insert into national_offers (id, brand_id, title) values ('o-a', 'b1', 'Offer')`)
    const saved = await one<{ result: string; tag_count: number }>(
      `select * from national_set_admin_classification('o-a', 'admin-1', $1, true)`,
      [[await tagId("pizza"), await tagId("family"), await tagId("family")]],
    )
    expect(saved).toEqual({ result: "saved", tag_count: 2 })
    expect(await offerTags("o-a")).toEqual(["family:admin", "pizza:admin"])

    await pg.query(`update national_offers set title = 'Changed title' where id = 'o-a'`)
    expect(await queueRow("o-a")).toEqual({ status: "admin", attempts: 0, admin_locked: true })
    expect(await claim()).not.toContain("o-a")
    expect(
      (await one<{ r: string }>(`select national_complete_offer_classification('o-a', 'worker-0001', '{}', $1, 'v1') as r`, ["b".repeat(64)]))
        ?.r,
    ).toBe("admin_locked")
    expect(await offerTags("o-a")).toEqual(["family:admin", "pizza:admin"])

    const sushi = (await one<{ id: string }>(`select id::text from tags where slug = 'sushi'`))!.id
    expect((await one<{ result: string }>(`select * from national_set_admin_classification('o-a', 'admin-1', $1, true)`, [[sushi]]))?.result).toBe(
      "invalid_tags",
    )

    const handedBack = await one<{ result: string }>(`select * from national_set_admin_classification('o-a', 'admin-1', '{}', false)`)
    expect(handedBack?.result).toBe("queued")
    expect(await queueRow("o-a")).toEqual({ status: "pending", attempts: 0, admin_locked: false })
    expect(await offerTags("o-a")).toEqual(["family:ai", "pizza:ai"])
  })

  it("retries three times, then flags Needs attention, and resolves the task once classified", async () => {
    await pg.query(`insert into national_offers (id, brand_id, title) values ('o-f', 'b1', 'Offer')`)
    const results: string[] = []
    for (let i = 0; i < 4; i++) {
      await pg.query(`update national_offer_classifications set next_attempt_at = now() - interval '1 minute' where offer_id = 'o-f'`)
      expect(await claim()).toContain("o-f")
      results.push((await one<{ r: string }>(`select national_fail_offer_classification('o-f', 'worker-0001', 'invalid_output') as r`))!.r)
    }
    expect(results).toEqual(["retry_scheduled", "retry_scheduled", "retry_scheduled", "needs_attention"])
    expect(await queueRow("o-f")).toEqual({ status: "needs_attention", attempts: 4, admin_locked: false })
    expect(await claim()).not.toContain("o-f")
    const task = await one<{ n: number }>(
      `select count(*)::int as n from national_admin_tasks where kind = 'classification_review' and offer_id = 'o-f' and status = 'open'`,
    )
    expect(task?.n).toBe(1)

    await pg.query(`select * from national_set_admin_classification('o-f', 'admin-1', $1, true)`, [[await tagId("pizza")]])
    const open = await one<{ n: number }>(
      `select count(*)::int as n from national_admin_tasks where kind = 'classification_review' and status = 'open'`,
    )
    expect(open?.n).toBe(0)
  })

  it("rejects a completion from a worker that lost its lease", async () => {
    await pg.query(`insert into national_offers (id, brand_id, title) values ('o-l', 'b1', 'Offer')`)
    await claim("worker-0001")
    expect(
      (await one<{ r: string }>(`select national_complete_offer_classification('o-l', 'worker-9999', '{}', $1, 'v1') as r`, ["c".repeat(64)]))?.r,
    ).toBe("lease_lost")
  })

  it("backfills stored offers without duplicating queued ones, and re-queues older classifier versions", async () => {
    await pg.query(`delete from national_offer_classifications`)
    await pg.query(`insert into national_offers (id, brand_id, title, publication_status) values ('o-arch', 'b1', 'Old', 'archived')`)
    await pg.query(`delete from national_offer_classifications where offer_id = 'o-arch'`)
    expect((await one<{ n: number }>(`select national_enqueue_classification_backfill('v2', 100) as n`))?.n).toBe(1)
    expect(await queueRow("o-arch")).toBeUndefined()
    expect((await one<{ n: number }>(`select national_enqueue_classification_backfill('v2', 100) as n`))?.n).toBe(0)

    await claim()
    await pg.query(`select national_complete_offer_classification('o-old', 'worker-0001', $1, $2, 'v1')`, [
      [await tagId("pizza")],
      "d".repeat(64),
    ])
    expect((await one<{ n: number }>(`select national_enqueue_classification_backfill('v2', 100) as n`))?.n).toBe(1)
    expect((await queueRow("o-old"))?.status).toBe("pending")
  })

  it("never completes a classification with zero valid tags", async () => {
    await pg.query(`select national_reconcile_classification_queue(500)`)
    await claim()
    const complete = async (tags: string[]) =>
      (await one<{ r: string }>(`select national_complete_offer_classification('o-old', 'worker-0001', $1, $2, 'v1') as r`, [
        tags,
        "e".repeat(64),
      ]))?.r
    expect(await complete([])).toBe("no_valid_tags")
    expect(await complete(["00000000-0000-0000-0000-000000000000"])).toBe("no_valid_tags")
    expect((await queueRow("o-old"))?.status).toBe("pending")
    const tags = await one<{ n: number }>(`select count(*)::int as n from national_offer_tags where offer_id = 'o-old'`)
    expect(tags?.n).toBe(0)
  })

  it("reconciles offers missing from the queue, idempotently and never archived ones", async () => {
    // o-old predates the migration's trigger, so it is the first missing row reconcile finds.
    expect((await one<{ n: number }>(`select national_reconcile_classification_queue(500) as n`))?.n).toBe(1)
    expect((await queueRow("o-old"))?.status).toBe("pending")
    await pg.query(`insert into national_offers (id, brand_id, title) values ('o-miss', 'b1', 'Missed')`)
    await pg.query(`insert into national_offers (id, brand_id, title, publication_status) values ('o-arch2', 'b1', 'Old', 'archived')`)
    await pg.query(`delete from national_offer_classifications where offer_id in ('o-miss', 'o-arch2')`)
    expect((await one<{ n: number }>(`select national_reconcile_classification_queue(500) as n`))?.n).toBe(1)
    expect((await queueRow("o-miss"))?.status).toBe("pending")
    expect(await queueRow("o-arch2")).toBeUndefined()
    expect((await one<{ n: number }>(`select national_reconcile_classification_queue(500) as n`))?.n).toBe(0)
  })

  it("counts classification spend against the shared monthly budget", async () => {
    const reserve = async (key: string, pence: number) =>
      (await one<{ result: string }>(`select * from national_reserve_classification_budget($1, 'o-old', $2, 1000, 200)`, [key, pence]))?.result
    expect(await reserve("cls:key-0", 5)).toBe("ai_disabled")

    await pg.query(`update national_automation_settings set ai_extraction_enabled = true, monthly_budget_pence = 10000`)
    expect(await reserve("cls:key-1", 5)).toBe("reserved")
    expect(await reserve("cls:key-1", 5)).toBe("already_reserved")
    expect(await reserve("cls:key-2", 9996)).toBe("budget_exceeded")
    const usage = await one<{ purpose: string; scan_run_id: string | null }>(
      `select purpose, scan_run_id from national_api_usage where idempotency_key = 'cls:key-1'`,
    )
    expect(usage).toEqual({ purpose: "classification", scan_run_id: null })
  })

  it("verifies, rolls back only its own objects, and reapplies cleanly", async () => {
    await pg.query(`select national_reconcile_classification_queue(500)`)
    const installed = await runVerify()
    expect(installed.length).toBeGreaterThan(10)
    expect(installed.filter((row) => row.ok === false)).toEqual([])

    const before = await one<{ n: number }>(`select count(*)::int as n from tags`)
    await pg.exec(rollback)
    const after = await one<{ local: number; reused: number }>(
      `select count(*)::int as local, count(*) filter (where slug in ('pizza', 'family-friendly', 'lunch', 'sushi'))::int as reused from tags`,
    )
    expect(after).toEqual({ local: 4, reused: 4 })
    expect(before!.n).toBeGreaterThan(4)
    expect(await one(`select to_regclass('public.national_offer_tags') as t`)).toEqual({ t: null })
    await pg.query(`insert into national_offers (id, brand_id, title) values ('o-after', 'b1', 'Still works')`)

    await pg.exec(migration)
    // o-after was inserted while the trigger was absent; the cron's reconcile step picks it up.
    expect((await one<{ n: number }>(`select national_reconcile_classification_queue(500) as n`))?.n).toBeGreaterThanOrEqual(1)
    expect((await runVerify()).filter((row) => row.ok === false)).toEqual([])
  })
})
