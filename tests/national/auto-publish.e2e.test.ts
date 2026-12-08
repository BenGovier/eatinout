import { beforeAll, describe, expect, it, vi } from "vitest"
import { createDatabase, harness } from "./support/pg-harness"

// Scan -> extract -> verify -> publish against the real migrations (PGlite). Providers are stubbed;
// image generation is stubbed so no storage is touched.

vi.mock("@/lib/supabase/admin", async () => ({ default: (await import("./support/pg-harness")).dbProxy }))

const v = (value: unknown, evidence: string) => ({ value, evidence })
const nul = { value: null, evidence: null }
const PAGE = [
  "# Bella Forno - Offers",
  "Students get 25% off all main courses every Wednesday when dining in.",
  "Book online at https://bellaforno.example/book to claim. Valid until 31 January 2027.",
  "Not available with any other offer. One discount per table.",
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
      eligible_customers: v("Students", "Students get 25% off"),
      redemption_method: v("link", "Book online at https://bellaforno.example/book to claim"),
      redemption_url: v("https://bellaforno.example/book", "https://bellaforno.example/book"),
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

import { runManualScan } from "@/lib/national/automation/discovery"
import { supabaseAutoPublishDeps } from "@/lib/national/automation/auto-publish"

const SOURCE = "44444444-4444-4444-8444-444444444444"
const ARTWORK = "https://cdn.example.com/national/bella/artwork.webp"

beforeAll(() => {
  vi.stubEnv("NATIONAL_AUTOMATION_ENABLED", "true")
  vi.stubEnv("FIRECRAWL_API_KEY", "fc-dummy-key-not-real")
  vi.stubEnv("OPENAI_API_KEY", "sk-dummy-key-not-real")
})

async function setup(logoUrl: string | null) {
  const { pg, db } = await createDatabase(`
    insert into national_brands (id, name, slug, status, logo_url) values
      ('bella', 'Bella Forno', 'bella-forno', 'active', ${logoUrl ? `'${logoUrl}'` : "null"});
  `)
  harness.db = db
  await pg.exec(`
    update national_automation_settings set manual_scanning_enabled = true, ai_extraction_enabled = true,
      auto_publication_enabled = true;
    insert into national_offer_sources (id, brand_id, url, allowed_host, source_type, status, permission_verified,
      terms_verified, verified_at, verified_by, created_by, updated_by, scan_frequency_hours) values
      ('${SOURCE}', 'bella', 'https://bellaforno.example/offers', 'bellaforno.example', 'official_page', 'active',
       true, true, now(), 'admin-1', 'admin-1', 'admin-1', 24);
  `)
  const autoPublish = {
    ...supabaseAutoPublishDeps(db as never, { fetch, resolve: async () => ["93.184.216.34"] }),
    prepareImage: async () => {
      const { error } = await db.rpc("national_automation_register_image", {
        p_brand_id: "bella",
        p_kind: "generated_artwork",
        p_content_sha256: "a".repeat(64),
        p_storage_path: "national/bella/artwork.webp",
        p_public_url: ARTWORK,
        p_source_url: null,
        p_width: 1280,
        p_height: 720,
        p_bytes: 98_000,
      })
      if (error) throw new Error(error.message)
      return ARTWORK
    },
  }
  const scan = () => runManualScan(db as never, "admin-1", { sourceId: SOURCE }, { autoPublish })
  return { pg, scan }
}

describe("national automatic publication", () => {
  it("publishes a verified offer from a verified source, then leaves it unchanged on rescan", async () => {
    const { pg, scan } = await setup("https://cdn.example.com/bella-forno/logo.png")

    const first = await scan()
    expect(first.status).toBe("completed")
    if (first.status !== "completed") return
    expect(first.automation).toMatchObject({ published: 1, exceptions: 0, failed: 0 })

    const offers = await pg.query<Record<string, unknown>>(
      `select title, deal_label, publication_status, offer_image_url, created_by, ends_at from national_offers`,
    )
    expect(offers.rows).toHaveLength(1)
    expect(offers.rows[0]).toMatchObject({
      title: "25% off main courses for students",
      publication_status: "published",
      offer_image_url: ARTWORK,
      created_by: "system:national-automation",
    })
    expect(String(offers.rows[0].deal_label)).toContain("25%")

    const destination = await pg.query<{ destination_url: string }>(`select destination_url from national_offer_destinations`)
    expect(destination.rows[0].destination_url).toBe("https://bellaforno.example/book")

    const candidate = await pg.query<{ review_status: string }>(`select review_status from national_offer_candidates`)
    expect(candidate.rows.map((row) => row.review_status)).not.toContain("pending")

    const audit = await pg.query<{ actor_user_id: string }>(
      `select actor_user_id from national_admin_audit_logs where entity_type = 'national_offer'`,
    )
    expect(audit.rows.length).toBeGreaterThan(0)
    expect(audit.rows.every((row) => row.actor_user_id === "system:national-automation")).toBe(true)

    const second = await scan()
    if (second.status === "completed") expect(second.automation).toMatchObject({ published: 0, failed: 0 })
    const after = await pg.query(`select id from national_offers`)
    expect(after.rows).toHaveLength(1)
  }, 120_000)

  it("keeps the candidate in the Approval Queue with a reason when the brand has no logo", async () => {
    const { pg, scan } = await setup(null)

    const result = await scan()
    expect(result.status).toBe("completed")
    if (result.status !== "completed") return
    expect(result.automation).toMatchObject({ published: 0, exceptions: 1 })

    const offers = await pg.query(`select id from national_offers where publication_status = 'published'`)
    expect(offers.rows).toHaveLength(0)

    const candidate = await pg.query<{ review_status: string; automation_status: string; automation_reasons: string[] }>(
      `select review_status, automation_status, automation_reasons from national_offer_candidates`,
    )
    expect(candidate.rows[0]).toMatchObject({ review_status: "pending", automation_status: "exception" })
    expect(candidate.rows[0].automation_reasons).toContain("brand_logo_missing")
  }, 120_000)
})
