import { describe, expect, it, vi } from "vitest"
import {
  findPromotionLinks,
  prioritisePromotionLinks,
  MAX_LINKED_PROMOTION_PAGES,
} from "@/lib/national/automation/extraction"
import {
  scanSource,
  type LifecycleCheck,
  type PipelineDeps,
  type RecordExtractionInput,
  type ScanSource,
  type ScanStore,
} from "@/lib/national/automation/scan-pipeline"
import type { ScrapeOutcome } from "@/lib/national/automation/firecrawl"

// Acceptance fixture modelled on the Hungry Horse offers page: a listing of deal cards, each linking to a detail
// page that carries the recurring day or time restriction.
const HOST = "www.hungryhorse.co.uk"
const LISTING_URL = `https://${HOST}/offers/`
const detailUrl = (slug: string) => `https://${HOST}/offers/${slug}/`

const DEALS = [
  {
    slug: "wednesday-steak-night",
    title: "Wednesday Steak Night",
    card: "Sizzle into midweek with our steak night offer.",
    detail: "Wednesday Steak Night. Available on Wednesdays only from 5pm. Any steak and a drink for £12.99 at participating pubs.",
  },
  {
    slug: "monday-mixed-grill",
    title: "Monday Mixed Grill",
    card: "Start the week with our mixed grill deal.",
    detail: "Monday Mixed Grill. Available on Mondays only. Our Hungry Horse mixed grill for £10.99 at participating pubs.",
  },
  {
    slug: "lunch-club",
    title: "Lunch Club",
    card: "Two courses from our lunch menu.",
    detail: "Lunch Club. Two courses for £8.99, served Monday to Friday from 12pm to 3pm only at selected pubs.",
  },
]

function listing(deals: { slug: string; title: string; card: string }[]) {
  return [
    "# Hungry Horse offers",
    ...deals.map((deal) => `## ${deal.title}\n\n${deal.card}\n\n[View deal](${detailUrl(deal.slug)})`),
    `[Privacy policy](https://${HOST}/privacy-policy/)`,
    `[Find a pub](https://${HOST}/pub-finder/)`,
    `[Home](https://${HOST}/)`,
  ].join("\n\n")
}

const nul = { value: null, evidence: null }
const PRICES: Record<string, [string, string]> = {
  "Wednesday Steak Night": ["£12.99", "a drink for £12.99"],
  "Monday Mixed Grill": ["£10.99", "mixed grill for £10.99"],
  "Lunch Club": ["£8.99", "Two courses for £8.99"],
}
const offer = (title: string, availability: string | null, evidence: string) => ({
  title: { value: title, evidence },
  deal_label: nul,
  description: nul,
  discount_percent: nul,
  promotional_price: { value: PRICES[title][0], evidence: PRICES[title][1] },
  voucher_code: nul,
  start_date: nul,
  expiry_date: nul,
  terms: nul,
  location_restrictions: nul,
  eligible_customers: nul,
  redemption_method: nul,
  redemption_url: nul,
  availability: availability ? { value: availability, evidence: availability } : nul,
})

function setup(pages: Record<string, string | null>, modelOffers: unknown[] = [], reserveRefusals: string[] = []) {
  const records: RecordExtractionInput[] = []
  const checks: LifecycleCheck[] = []
  let n = 0
  const store: ScanStore = {
    reserve: vi.fn(async (input) => {
      if (reserveRefusals.some((key) => input.idempotencyKey.includes(key))) {
        return { allowed: false, result: "budget_exceeded" as const, usageId: null }
      }
      return { allowed: true, result: "reserved" as const, usageId: `${input.provider}-${++n}` }
    }),
    authorize: vi.fn(async () => ({ allowed: true, result: "authorized" as const })),
    settle: vi.fn(async () => "ok" as const),
    brandContext: vi.fn(async () => ({ brandName: "Hungry Horse", manualOffers: [], knownOffers: [] })),
    recordExtraction: vi.fn(async (input) => {
      records.push(input)
      return { result: "ok", sourceScanId: "scan-1", candidatesNew: input.candidates.length, candidatesChanged: 0, candidatesDuplicate: 0 }
    }),
  } as unknown as ScanStore
  const scrape = vi.fn(async ({ url }: { url: string }): Promise<ScrapeOutcome> => {
    const markdown = pages[url]
    if (markdown === undefined || markdown === null) {
      return { kind: "failed", credits: 0, code: "http_error", message: "Not found", siteStatus: 404 } as unknown as ScrapeOutcome
    }
    return { kind: "ok", credits: 1, markdown, finalUrl: url, siteStatus: 200, title: "Hungry Horse" }
  })
  const extract = vi.fn(async () => ({
    kind: "ok" as const,
    inputTokens: 900,
    outputTokens: 120,
    content: JSON.stringify({ offers: modelOffers }),
    refusal: false,
    truncated: false,
  }))
  const deps = {
    store,
    scrape,
    extract,
    resolve: async () => ["93.184.216.34"],
    config: {
      firecrawlApiKey: "fc-test-key-123",
      openaiApiKey: "sk-test-key-123",
      openaiModel: "gpt-4o-mini",
      firecrawlPencePerCredit: 1,
      openaiInputPencePerMillion: 15,
      openaiOutputPencePerMillion: 60,
    },
    limits: { maxInputTokensPerExtraction: 12000, maxOutputTokensPerExtraction: 1500 },
  } as unknown as PipelineDeps
  const source: ScanSource = {
    id: "22222222-2222-4222-8222-222222222222",
    brand_id: "11111111-1111-4111-8111-111111111111",
    url: LISTING_URL,
    allowed_host: HOST,
    verified_at: "2026-12-01T00:00:00Z",
    last_extracted_content_hash: null,
    last_extraction_status: null,
  }
  const scan = (overrides: Partial<ScanSource> = {}) =>
    scanSource(deps, {
      runId: "run-1",
      leaseOwner: "worker-1",
      source: { ...source, ...overrides },
      onCheck: async (check) => {
        checks.push(check)
        return 0
      },
    })
  return { scan, scrape, extract, records, checks, store }
}

const allPages = (deals = DEALS) => ({
  [LISTING_URL]: listing(deals),
  ...Object.fromEntries(deals.map((deal) => [detailUrl(deal.slug), `# ${deal.title}\n\n${deal.detail}`])),
})

describe("promotion detail link discovery", () => {
  it("finds the Hungry Horse deal pages and ignores site links", () => {
    const links = findPromotionLinks(listing(DEALS), LISTING_URL, HOST)
    expect(links.map((link) => link.url)).toEqual(DEALS.map((deal) => detailUrl(deal.slug)))
  })

  it("fetches offers expiring soon or awaiting review first", () => {
    const links = findPromotionLinks(listing(DEALS), LISTING_URL, HOST)
    const ordered = prioritisePromotionLinks(
      links,
      [
        { title: "Lunch Club", endsOn: "2026-12-12" },
        { title: "Monday Mixed Grill", needsReview: true },
      ],
      "2026-12-09",
    )
    expect(ordered.map((link) => link.url)).toEqual([
      detailUrl("lunch-club"),
      detailUrl("monday-mixed-grill"),
      detailUrl("wednesday-steak-night"),
    ])
  })
})

describe("Hungry Horse acceptance", () => {
  it("reads every deal page, captures recurring availability and keeps both URLs as evidence", async () => {
    const t = setup(allPages(), [
      offer("Wednesday Steak Night", "Available on Wednesdays only from 5pm", "Wednesday Steak Night"),
      offer("Monday Mixed Grill", "Available on Mondays only", "Monday Mixed Grill"),
      offer("Lunch Club", "served Monday to Friday from 12pm to 3pm only at selected pubs", "Lunch Club"),
    ])
    const summary = await t.scan()

    for (const deal of DEALS) {
      expect(t.scrape.mock.calls.some(([input]) => input.url === detailUrl(deal.slug))).toBe(true)
    }
    expect(t.scrape.mock.calls.some(([input]) => input.url.includes("privacy"))).toBe(false)
    expect(t.extract).toHaveBeenCalledTimes(2)
    const core = (t.extract.mock.calls[0] as unknown as [{ user: string }])[0].user
    expect(core).not.toContain("Linked promotion page:")
    const user = (t.extract.mock.calls[1] as unknown as [{ user: string }])[0].user
    expect(user).toContain(`Linked promotion page: ${detailUrl("wednesday-steak-night")}`)
    expect(user).toContain("Wednesdays only from 5pm")

    expect(summary.linkedPromotions).toMatchObject({ discovered: 3, scanned: 3, unavailable: 0, overLimit: 0 })
    expect(summary.check?.complete).toBe(true)

    const candidates = t.records[0].candidates as unknown as Record<string, unknown>[]
    expect(candidates).toHaveLength(3)
    const steak = JSON.stringify(candidates.find((c) => JSON.stringify(c).includes("Wednesday Steak Night")))
    expect(steak).toContain("Wednesdays only from 5pm")
    expect(steak).toContain(LISTING_URL)
    expect(steak).toContain(detailUrl("wednesday-steak-night"))
  })

  it("records one offer when the listing card and detail page describe the same deal", async () => {
    const t = setup(allPages(), [
      offer("Wednesday Steak Night", null, "Wednesday Steak Night"),
      offer("Wednesday Steak Night", "Available on Wednesdays only from 5pm", "Wednesday Steak Night"),
    ])
    await t.scan()
    const candidates = t.records[0].candidates as unknown as Record<string, unknown>[]
    expect(candidates).toHaveLength(1)
    expect(JSON.stringify(candidates[0])).toContain("Wednesdays only from 5pm")
  })

  it("flags an unreadable deal page for review and never treats the check as complete", async () => {
    const pages = { ...allPages(), [detailUrl("lunch-club")]: null }
    const t = setup(pages, [offer("Wednesday Steak Night", null, "Wednesday Steak Night")])
    const summary = await t.scan()
    expect(summary.linkedPromotions).toMatchObject({ discovered: 3, scanned: 2, unavailable: 1 })
    expect(summary.linkedPromotions?.skipped).toEqual([{ url: detailUrl("lunch-club"), reason: "unavailable" }])
    expect(summary.check?.complete).toBe(false)
  })

  it("records pages refused by the budget as over budget without withdrawing offers", async () => {
    const t = setup(allPages(), [], ["promotion:1"])
    const summary = await t.scan()
    expect(summary.linkedPromotions).toMatchObject({ scanned: 1, overBudget: 2 })
    expect(summary.check?.complete).toBe(false)
  })

  it(`reads at most ${MAX_LINKED_PROMOTION_PAGES} deal pages and flags the rest`, async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      slug: `deal-${i + 1}`,
      title: `Deal ${i + 1}`,
      card: `Deal number ${i + 1} at participating pubs.`,
      detail: `Deal ${i + 1}. Available on Tuesdays only.`,
    }))
    const t = setup(allPages(many))
    const summary = await t.scan()
    const detailFetches = t.scrape.mock.calls.filter(([input]) => /\/offers\/deal-/.test(input.url))
    expect(detailFetches).toHaveLength(MAX_LINKED_PROMOTION_PAGES)
    expect(summary.linkedPromotions).toMatchObject({ discovered: 12, scanned: 10, overLimit: 2 })
    expect(summary.check?.complete).toBe(false)
  })

  it("re-extracts when only a deal page changed", async () => {
    const first = setup(allPages())
    await first.scan()
    const hash = first.records[0].contentHash as string
    expect(hash).toBeTruthy()

    const same = setup(allPages())
    await same.scan({ last_extracted_content_hash: hash, last_extraction_status: "succeeded" })
    expect(same.extract).not.toHaveBeenCalled()

    const changedDeals = DEALS.map((deal) =>
      deal.slug === "lunch-club" ? { ...deal, detail: "Lunch Club. Offer ends 31st December 2026. Two courses for £8.99." } : deal,
    )
    const changed = setup(allPages(changedDeals))
    await changed.scan({ last_extracted_content_hash: hash, last_extraction_status: "succeeded" })
    expect(changed.extract).toHaveBeenCalled()
  })

  it("keeps core offers when enrichment fails and does not treat the check as complete", async () => {
    const pages = allPages()
    pages[LISTING_URL] = `${pages[LISTING_URL]}\n\nWednesday Steak Night: any steak and a drink for £12.99.`
    const t = setup(pages, [offer("Wednesday Steak Night", null, "Wednesday Steak Night")])
    t.extract.mockImplementationOnce(async () => ({
      kind: "ok" as const,
      inputTokens: 900,
      outputTokens: 120,
      content: JSON.stringify({ offers: [offer("Wednesday Steak Night", null, "Wednesday Steak Night")] }),
      refusal: false,
      truncated: false,
    }))
    t.extract.mockImplementationOnce(async () => ({
      kind: "ok" as const,
      inputTokens: 900,
      outputTokens: 0,
      content: "",
      refusal: false,
      truncated: true,
    }))
    const summary = await t.scan()
    expect(t.records[0].extractionStatus).toBe("succeeded")
    expect(t.records[0].candidates).toHaveLength(1)
    expect(summary.linkedPromotions).toMatchObject({ enrichment: "failed" })
    expect(summary.check?.complete).toBe(false)
  })

  it("reserves core extraction before any deal page is fetched", async () => {
    const t = setup(allPages(), [offer("Wednesday Steak Night", null, "Wednesday Steak Night")])
    await t.scan()
    const keys = (t.store.reserve as unknown as { mock: { calls: [{ idempotencyKey: string }][] } }).mock.calls.map(
      ([input]) => input.idempotencyKey,
    )
    const coreIndex = keys.findIndex((key) => key.endsWith(":core"))
    const firstPromotion = keys.findIndex((key) => key.includes(":promotion:"))
    expect(coreIndex).toBeGreaterThanOrEqual(0)
    expect(coreIndex).toBeLessThan(firstPromotion)
  })

  it("fetches a deal linked twice only once", async () => {
    const pages = allPages()
    pages[LISTING_URL] = `${pages[LISTING_URL]}\n\n[Steak again](${detailUrl("wednesday-steak-night")}?utm_source=x)`
    const t = setup(pages)
    await t.scan()
    const fetches = t.scrape.mock.calls.filter(([input]) => input.url.includes("wednesday-steak-night"))
    expect(fetches).toHaveLength(1)
  })
})
