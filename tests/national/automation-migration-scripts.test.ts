import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { createDatabase } from "./support/pg-harness"

const supabaseDir = join(__dirname, "..", "..", "supabase")
const read = (path: string) => readFileSync(join(supabaseDir, path), "utf8")

const migration = read("migrations/20261209120000_national_offer_automation.sql")
const rollback = read("scripts/20261209120000_national_offer_automation_rollback.sql")
const verify = read("scripts/20261209120000_national_offer_automation_verify.sql")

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
})
