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
// A different page fingerprint forces re-extraction of the same offer (same offer key) on the next scan.
const pageState = { markdown: PAGE }
const CHANGED_PAGE = `${PAGE}\n\nOur new spring menu is now available.`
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
  firecrawlScrape: async () => ({ kind: "ok", credits: 1, markdown: pageState.markdown, finalUrl: "https://bellaforno.example/offers", siteStatus: 200, title: "Offers" }),
}))
vi.mock("@/lib/national/automation/openai", async (orig) => ({
  ...(await orig<object>()),
  openaiExtract: async () => ({ kind: "ok", inputTokens: 900, outputTokens: 120, content: MODEL_OUTPUT, refusal: false, truncated: false }),
}))
vi.mock("@/lib/national/automation/target-safety", async (orig) => ({ ...(await orig<object>()), defaultResolver: async () => ["93.184.216.34"] }))

import { runManualScan } from "@/lib/national/automation/discovery"
import { prepareOfferImage, supabaseAutoPublishDeps } from "@/lib/national/automation/auto-publish"
import { offerKey } from "@/lib/national/automation/extraction"

const SOURCE = "44444444-4444-4444-8444-444444444444"
const ARTWORK = "https://cdn.example.com/national/bella/artwork.webp"

beforeAll(() => {
  vi.stubEnv("NATIONAL_AUTOMATION_ENABLED", "true")
  vi.stubEnv("FIRECRAWL_API_KEY", "fc-dummy-key-not-real")
  vi.stubEnv("OPENAI_API_KEY", "sk-dummy-key-not-real")
})

async function setup(logoUrl: string | null) {
  pageState.markdown = PAGE
  const { pg, db } = await createDatabase(`
    insert into national_brands (id, name, slug, status, logo_url) values
      ('bella', 'Bella Forno', 'bella-forno', 'active', ${logoUrl ? `'${logoUrl}'` : "null"});
  `)
  harness.db = db
  await pg.exec(`
    update national_automation_settings set manual_scanning_enabled = true, ai_extraction_enabled = true,
      auto_expiry_enabled = true, scheduled_scanning_enabled = true, auto_publication_enabled = true;
    insert into national_offer_sources (id, brand_id, url, allowed_host, source_type, status, permission_verified,
      terms_verified, verified_at, verified_by, created_by, updated_by, scan_frequency_hours,
      image_reuse_authorised, image_hosts) values
      ('${SOURCE}', 'bella', 'https://bellaforno.example/offers', 'bellaforno.example', 'official_page', 'active',
       true, true, now(), 'admin-1', 'admin-1', 'admin-1', 24, true, '{bellaforno.example}');
  `)
  const autoPublish = {
    ...supabaseAutoPublishDeps(db as never, { fetch, resolve: async () => ["93.184.216.34"] }),
    // Mirrors the official-image sync: observe the promotion's image, register it, attach it, then let the
    // production lookup choose it, so publication goes through the same authorisation rule as live scans.
    prepareImage: async (input: Parameters<ReturnType<typeof supabaseAutoPublishDeps>["prepareImage"]>[0]) => {
      const { data: observed, error: observeError } = await db.rpc("national_automation_observe_image", {
        p_source_id: SOURCE,
        p_offer_key: input.offerKey,
        p_image_url: "https://bellaforno.example/images/students.jpg",
        p_image_url_sha256: "b".repeat(64),
        p_page_url: "https://bellaforno.example/offers",
        p_method: "card",
        p_basis: "card_heading",
        p_alt_text: null,
        p_heading: "25% off main courses for students",
      })
      if (observeError) throw new Error(observeError.message)
      const { data: registered, error } = await db.rpc("national_automation_register_image", {
        p_brand_id: "bella",
        p_kind: "authorised_source",
        p_content_sha256: "a".repeat(64),
        p_storage_path: "national/bella/artwork.webp",
        p_public_url: ARTWORK,
        p_source_url: "https://bellaforno.example/images/students.jpg",
        p_width: 1280,
        p_height: 720,
        p_bytes: 98_000,
      })
      if (error) throw new Error(error.message)
      const observation = (Array.isArray(observed) ? observed[0] : observed) as { observation_id: string }
      const image = (Array.isArray(registered) ? registered[0] : registered) as { image_id: string }
      const { error: attachError } = await db.rpc("national_automation_attach_observed_image", {
        p_observation_id: observation.observation_id,
        p_content_sha256: "a".repeat(64),
        p_image_id: image.image_id,
      })
      if (attachError) throw new Error(attachError.message)
      return prepareOfferImage(db as never, { source: input.source, offerKey: input.offerKey })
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
      created_by: null,
    })
    expect(String(offers.rows[0].deal_label)).toContain("25%")

    const destination = await pg.query<{ destination_url: string }>(`select destination_url from national_offer_destinations`)
    expect(destination.rows[0].destination_url).toBe("https://bellaforno.example/book")

    const candidate = await pg.query<{ review_status: string }>(`select review_status from national_offer_candidates`)
    expect(candidate.rows.map((row) => row.review_status)).not.toContain("pending")

    const audit = await pg.query<{ actor_user_id: string | null; after_summary: Record<string, unknown> }>(
      `select actor_user_id, after_summary from national_admin_audit_logs where entity_type = 'national_offer'`,
    )
    expect(audit.rows.length).toBeGreaterThan(0)
    expect(
      audit.rows.every(
        (row) =>
          row.actor_user_id === null &&
          row.after_summary.actor_type === "system" &&
          row.after_summary.system_actor === "system:national-automation",
      ),
    ).toBe(true)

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

const LOGO = "https://cdn.example.com/bella-forno/logo.png"

async function publishedOffer() {
  const ctx = await setup(LOGO)
  const first = await ctx.scan()
  expect(first.status).toBe("completed")
  const offer = await ctx.pg.query<{ id: string }>(`select id from national_offers`)
  expect(offer.rows).toHaveLength(1)
  return { ...ctx, offerId: offer.rows[0].id }
}

describe("national automatic publication protections", () => {
  it("never replaces an existing affiliate destination", async () => {
    const { pg, scan, offerId } = await publishedOffer()
    const affiliate = "https://partner.example/track?offer=bella-25"
    await pg.query(`update national_offer_destinations set destination_url = $1 where offer_id = $2`, [affiliate, offerId])

    pageState.markdown = CHANGED_PAGE
    await scan()

    const destination = await pg.query<{ destination_url: string }>(
      `select destination_url from national_offer_destinations where offer_id = $1`,
      [offerId],
    )
    expect(destination.rows[0].destination_url).toBe(affiliate)
    const offers = await pg.query<{ publication_status: string }>(`select publication_status from national_offers`)
    expect(offers.rows).toEqual([{ publication_status: "published" }])
  }, 120_000)

  it("never changes an offer that was added manually", async () => {
    // Manual offers cannot carry an automation offer key (national_offers_manual_has_no_automation_links), so
    // automation can never match, update or publish one, even when the titles are identical.
    const { pg, scan } = await setup(LOGO)
    await pg.query(
      `insert into national_offers (id, brand_id, title, offer_image_url, publication_status)
       values ('bella-manual', 'bella', '25% off main courses for students', $1, 'draft')`,
      [ARTWORK],
    )
    await expect(
      pg.query(`update national_offers set offer_key = $1 where id = 'bella-manual'`, [
        offerKey("bella", "25% off main courses for students", "Students"),
      ]),
    ).rejects.toThrow()

    pageState.markdown = CHANGED_PAGE
    await scan()

    const manual = await pg.query<{ title: string; publication_status: string; origin: string }>(
      `select title, publication_status, origin from national_offers where id = 'bella-manual'`,
    )
    expect(manual.rows).toEqual([{ title: "25% off main courses for students", publication_status: "draft", origin: "manual" }])
    const destinations = await pg.query(`select offer_id from national_offer_destinations where offer_id = 'bella-manual'`)
    expect(destinations.rows).toHaveLength(0)
  }, 120_000)

  it("never republishes an archived offer", async () => {
    const { pg, scan, offerId } = await publishedOffer()
    await pg.query(`update national_offers set publication_status = 'archived' where id = $1`, [offerId])

    pageState.markdown = CHANGED_PAGE
    await scan()

    const offers = await pg.query<{ publication_status: string }>(`select publication_status from national_offers`)
    expect(offers.rows).toEqual([{ publication_status: "archived" }])
  }, 120_000)

  it("pauses only automation offers past their stored end date, and only while expiry is on", async () => {
    const { pg, offerId } = await publishedOffer()
    await pg.query(`update national_offers set ends_at = now() - interval '1 day' where id = $1`, [offerId])
    await pg.query(
      `insert into national_offers (id, brand_id, title, offer_image_url, publication_status, ends_at)
       values ('bella-manual', 'bella', 'Kids eat free on Sundays', $1, 'published', now() - interval '1 day')`,
      [ARTWORK],
    )
    const status = async (id: string) =>
      (await pg.query<{ publication_status: string }>(`select publication_status from national_offers where id = $1`, [id]))
        .rows[0].publication_status

    // Automatic publication cannot stay on without lifecycle monitoring.
    await pg.query(`update national_automation_settings set auto_publication_enabled = false, auto_expiry_enabled = false`)
    await pg.query(`select * from national_automation_expire_offers(50)`)
    expect(await status(offerId)).toBe("published")

    await pg.query(`update national_automation_settings set auto_expiry_enabled = true, auto_publication_enabled = true`)
    await pg.query(`select * from national_automation_expire_offers(50)`)
    expect(await status(offerId)).toBe("paused")
    expect(await status("bella-manual")).toBe("published")

    const audit = await pg.query<{ actor_user_id: string | null; system_actor: string }>(
      `select actor_user_id, after_summary ->> 'system_actor' as system_actor
       from national_admin_audit_logs where action = 'automation.offer_expired' and entity_id = $1`,
      [offerId],
    )
    expect(audit.rows).toEqual([{ actor_user_id: null, system_actor: "system:national-automation" }])
  }, 120_000)
})
