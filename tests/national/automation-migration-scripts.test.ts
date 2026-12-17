import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { createDatabase } from "./support/pg-harness"

const supabaseDir = join(__dirname, "..", "..", "supabase")
const read = (path: string) => readFileSync(join(supabaseDir, path), "utf8")

const migration = read("migrations/20261209120000_national_offer_automation.sql")
const rollback = read("scripts/20261209120000_national_offer_automation_rollback.sql")
const verify = read("scripts/20261209120000_national_offer_automation_verify.sql")
const lifecycleMigration = read("migrations/20261210120000_national_offer_lifecycle.sql")
const lifecycleRollback = read("scripts/20261210120000_national_offer_lifecycle_rollback.sql")
const officialImagesRollback = read("scripts/20261212120000_national_official_images_rollback.sql")

type CheckRow = { check_name: string; ok: boolean }

describe("national offer automation migration scripts", () => {
  it("verifies, rolls back only its own objects, and reapplies cleanly", async () => {
    const { pg } = await createDatabase("")

    const runVerify = async () => {
      const results = (await pg.exec(verify)) as unknown as { rows: CheckRow[] }[]
      return results.flatMap((result) => result.rows)
    }

    const installed = await runVerify()
    expect(installed.length).toBeGreaterThan(0)
    expect(installed.filter((row) => !row.ok)).toEqual([])

    // Later migrations build on this one, so they are rolled back first, newest first.
    await pg.exec(officialImagesRollback)
    await pg.exec(lifecycleRollback)
    await pg.exec(rollback)

    const functions = await pg.query<{ n: number }>(
      `select count(*)::int as n from pg_proc where proname like 'national_automation_%'`,
    )
    expect(functions.rows[0].n).toBe(0)

    const columns = await pg.query<{ n: number }>(
      `select count(*)::int as n from information_schema.columns
       where table_schema = 'public'
         and column_name in ('image_reuse_authorised', 'automation_status', 'automation_reasons', 'automation_checked_at')`,
    )
    expect(columns.rows[0].n).toBe(0)

    const imagesTable = await pg.query<{ gone: boolean }>(
      `select to_regclass('public.national_automation_images') is null as gone`,
    )
    expect(imagesTable.rows[0].gone).toBe(true)

    const earlierFunctions = await pg.query<{ n: number }>(
      `select count(*)::int as n from pg_proc
       where proname in ('national_approve_candidate', 'national_record_source_extraction', 'national_lease_source')`,
    )
    expect(earlierFunctions.rows[0].n).toBe(3)

    await pg.exec(migration)
    const reapplied = await runVerify()
    expect(reapplied.filter((row) => !row.ok)).toEqual([])
  }, 120_000)

  it("rolls back and reapplies the lifecycle migration cleanly", async () => {
    const { pg } = await createDatabase("")
    const lifecycleObjects = async () =>
      (
        await pg.query<{ functions: number; columns: number }>(
          `select
             (select count(*)::int from pg_proc where proname in
               ('national_automation_record_check', 'national_automation_pause_unverified', 'national_offers_clear_lifecycle_reason')) as functions,
             (select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'national_offers'
               and column_name in ('lifecycle_missing_checks', 'lifecycle_paused_reason')) as columns`,
        )
      ).rows[0]

    expect(await lifecycleObjects()).toEqual({ functions: 3, columns: 2 })
    await pg.exec(lifecycleRollback)
    expect(await lifecycleObjects()).toEqual({ functions: 0, columns: 0 })
    const expiry = await pg.query<{ n: number }>(
      `select count(*)::int as n from pg_proc where proname = 'national_automation_expire_offers'`,
    )
    expect(expiry.rows[0].n).toBe(1)
    await pg.exec(lifecycleMigration)
    expect(await lifecycleObjects()).toEqual({ functions: 3, columns: 2 })
  }, 120_000)
})
