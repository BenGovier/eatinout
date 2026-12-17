import { describe, expect, it, vi } from "vitest"
import { scanSource, reconcileOfferKeys, type PipelineDeps, type ScanSource, type ScanStore, type RecordExtractionInput } from "@/lib/national/automation/scan-pipeline"
import { contentFingerprint, normaliseContent } from "@/lib/national/automation/fingerprint"
import { offerKey } from "@/lib/national/automation/extraction"
import type { ScrapeOutcome } from "@/lib/national/automation/firecrawl"
import type { ExtractOutcome } from "@/lib/national/automation/openai"

const BRAND = "11111111-1111-4111-8111-111111111111"
const PAGE = [
  "# Pizza Palace student offers",
  "Students get 20% off all large pizzas every Tuesday when ordering online.",
  "Use code STUDENT20 at checkout. Valid at participating UK restaurants only.",
  "Offer cannot be combined with any other promotion. Proof of student status may be requested.",
  "Order now at pizzapalace.example and enjoy a hot meal delivered to your door.",
].join("\n\n")

const nul = { value: null, evidence: null }
const modelOutput = (title = "20% off large pizzas for students") =>
  JSON.stringify({
    offers: [
      {
        title: { value: title, evidence: "Students get 20% off all large pizzas every Tuesday" },
        deal_label: nul,
        description: nul,
        discount_percent: { value: 20, evidence: "Students get 20% off all large pizzas" },
        promotional_price: nul,
        voucher_code: { value: "STUDENT20", evidence: "Use code STUDENT20 at checkout" },
        start_date: nul,
        expiry_date: nul,
        terms: nul,
        location_restrictions: nul,
        eligible_customers: nul,
        redemption_method: nul,
        redemption_url: nul,
      },
    ],
  })

function source(overrides: Partial<ScanSource> = {}): ScanSource {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    brand_id: BRAND,
    url: "https://pizzapalace.example/offers",
    allowed_host: "pizzapalace.example",
    verified_at: "2026-12-01T00:00:00Z",
    last_extracted_content_hash: null,
    last_extraction_status: null,
    ...overrides,
  }
}

function makeStore(overrides: Partial<ScanStore> = {}) {
  const records: RecordExtractionInput[] = []
  const settles: { usageId: string; outcome: unknown }[] = []
  const reserves: string[] = []
  let n = 0
  const store: ScanStore = {
    reserve: vi.fn(async (input) => {
      reserves.push(input.provider)
      return { allowed: true, result: "reserved" as const, usageId: `${input.provider}-${++n}` }
    }),
    authorize: vi.fn(async () => ({ allowed: true, result: "authorized" as const })),
    settle: vi.fn(async (usageId, outcome) => {
      settles.push({ usageId, outcome })
      return "ok" as const
    }),
    brandContext: vi.fn(async () => ({ brandName: "Pizza Palace", manualOffers: [], knownOffers: [] })),
    recordExtraction: vi.fn(async (input) => {
      records.push(input)
      return { result: "ok", sourceScanId: "scan-1", candidatesNew: input.candidates.length, candidatesChanged: 0, candidatesDuplicate: 0 }
    }),
    ...overrides,
  }
  return { store, records, settles, reserves }
}

const okScrape = (markdown = PAGE, finalUrl: string | null = "https://pizzapalace.example/offers"): ScrapeOutcome => ({
  kind: "ok", credits: 1, markdown, finalUrl, siteStatus: 200, title: "Offers",
})
const okExtract = (content = modelOutput()): ExtractOutcome => ({
  kind: "ok", inputTokens: 900, outputTokens: 120, content, refusal: false, truncated: false,
})

function deps(store: ScanStore, scrape: ScrapeOutcome, extract: ExtractOutcome = okExtract()): PipelineDeps & {
  scrapeFn: ReturnType<typeof vi.fn>
  extractFn: ReturnType<typeof vi.fn>
} {
  const scrapeFn = vi.fn(async () => scrape)
  const extractFn = vi.fn(async () => extract)
  return {
    store,
    scrape: scrapeFn,
    extract: extractFn,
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
    scrapeFn,
    extractFn,
  }
}

const run = { runId: "run-1", leaseOwner: "worker-1" }

describe("scan pipeline", () => {
  it("scrapes, extracts, verifies evidence and records a candidate, committing actual usage", async () => {
    const { store, records, settles } = makeStore()
    const d = deps(store, okScrape())
    const summary = await scanSource(d, { ...run, source: source() })
    expect(summary.outcome).toBe("recorded")
    expect(records).toHaveLength(1)
    expect(records[0].scanStatus).toBe("changed")
    expect(records[0].extractionStatus).toBe("succeeded")
    expect(records[0].candidates).toHaveLength(1)
    expect(records[0].candidates[0].extracted.discount_percent).toBe(20)
    expect(records[0].candidates[0].evidence.title).toContain("20% off")
    expect(settles.map((s) => s.outcome)).toEqual([
      { kind: "committed", provider: "firecrawl", costPence: 1, credits: 1 },
      { kind: "committed", provider: "openai", costPence: 1, inputTokens: 900, outputTokens: 120 },
    ])
  })

  it("skips AI when content matches the last successful extraction fingerprint", async () => {
    const { store, records, reserves } = makeStore()
    const hash = contentFingerprint(normaliseContent(PAGE))
    const d = deps(store, okScrape())
    await scanSource(d, { ...run, source: source({ last_extracted_content_hash: hash, last_extraction_status: "succeeded" }) })
    expect(d.extractFn).not.toHaveBeenCalled()
    expect(reserves).toEqual(["firecrawl"])
    expect(records[0]).toMatchObject({ scanStatus: "unchanged", extractionStatus: "not_needed" })
  })

  it("re-extracts when the matching fingerprint came from a failed extraction", async () => {
    const { store } = makeStore()
    const hash = contentFingerprint(normaliseContent(PAGE))
    const d = deps(store, okScrape())
    await scanSource(d, { ...run, source: source({ last_extracted_content_hash: hash, last_extraction_status: "failed" }) })
    expect(d.extractFn).toHaveBeenCalledOnce()
  })

  it("records invalid AI output as a failed extraction with no candidates", async () => {
    const { store, records } = makeStore()
    await scanSource(deps(store, okScrape(), okExtract("not json")), { ...run, source: source() })
    expect(records[0]).toMatchObject({ scanStatus: "changed", extractionStatus: "failed", errorCode: "invalid_ai_output", candidates: [] })
  })

  it("drops an offer whose evidence is not on the page", async () => {
    const { store, records } = makeStore()
    const fabricated = modelOutput().replace("Students get 20% off all large pizzas every Tuesday", "Everyone gets 50% off forever")
    await scanSource(deps(store, okScrape(), okExtract(fabricated)), { ...run, source: source() })
    expect(records[0].extractionStatus).toBe("succeeded")
    expect(records[0].candidates).toHaveLength(0)
  })

  it("leaves an unknown-billing scrape reserved and never calls AI", async () => {
    for (const outcome of [
      { kind: "unknown", code: "rate_limited", httpStatus: 429 },
      { kind: "unknown", code: "provider_payment", httpStatus: 402 },
      { kind: "unknown", code: "provider_timeout", httpStatus: null },
    ] as ScrapeOutcome[]) {
      const { store, records, settles } = makeStore()
      const d = deps(store, outcome)
      const summary = await scanSource(d, { ...run, source: source() })
      expect(settles).toHaveLength(0)
      expect(summary.unsettledUsageIds).toEqual(["firecrawl-1"])
      expect(d.extractFn).not.toHaveBeenCalled()
      expect(records[0]).toMatchObject({ scanStatus: "failed", extractionStatus: "skipped" })
    }
  })

  it("settles a 401 as committed at zero, never released", async () => {
    const { store, settles } = makeStore()
    await scanSource(deps(store, { kind: "not_charged", code: "provider_auth", httpStatus: 401 }), { ...run, source: source() })
    expect(settles).toEqual([{ usageId: "firecrawl-1", outcome: { kind: "committed", provider: "firecrawl", costPence: 0, credits: 0 } }])
  })

  it("leaves an unknown-billing AI call reserved and records a failed extraction", async () => {
    const { store, records, settles } = makeStore()
    const summary = await scanSource(deps(store, okScrape(), { kind: "unknown", code: "provider_unavailable", httpStatus: 503 }), {
      ...run,
      source: source(),
    })
    expect(settles).toHaveLength(1)
    expect(summary.unsettledUsageIds).toEqual(["openai-2"])
    expect(records[0]).toMatchObject({ extractionStatus: "failed", candidates: [] })
  })

  it("refuses a redirect to any other host, including the www twin", async () => {
    for (const finalUrl of ["https://www.pizzapalace.example/offers", "https://evil.example/offers"]) {
      const { store, records } = makeStore()
      const d = deps(store, okScrape(PAGE, finalUrl))
      await scanSource(d, { ...run, source: source() })
      expect(d.extractFn).not.toHaveBeenCalled()
      expect(records[0]).toMatchObject({ scanStatus: "failed", errorCode: "redirect_unapproved" })
    }
  })

  it("never dispatches to a private address or unapproved host", async () => {
    const { store, records, reserves } = makeStore()
    const d = { ...deps(store, okScrape()), resolve: async () => ["10.0.0.5"] }
    await scanSource(d, { ...run, source: source() })
    expect(reserves).toHaveLength(0)
    expect(records[0].errorCode).toBe("private_network")
  })

  it("does not dispatch when the budget is refused, and releases when dispatch is refused", async () => {
    const refused = makeStore({ reserve: vi.fn(async () => ({ allowed: false, result: "daily_credit_limit" as const, usageId: null })) })
    const d1 = deps(refused.store, okScrape())
    await scanSource(d1, { ...run, source: source() })
    expect(d1.scrapeFn).not.toHaveBeenCalled()
    expect(refused.records[0].errorCode).toBe("daily_credit_limit")

    const blocked = makeStore({ authorize: vi.fn(async () => ({ allowed: false, result: "scanning_disabled" as const })) })
    const d2 = deps(blocked.store, okScrape())
    await scanSource(d2, { ...run, source: source() })
    expect(d2.scrapeFn).not.toHaveBeenCalled()
    expect(blocked.settles).toEqual([{ usageId: "firecrawl-1", outcome: { kind: "released" } }])
  })

  it("reports lease loss from the database", async () => {
    const { store } = makeStore({
      recordExtraction: vi.fn(async () => ({ result: "lease_lost", sourceScanId: null, candidatesNew: 0, candidatesChanged: 0, candidatesDuplicate: 0 })),
    })
    const summary = await scanSource(deps(store, okScrape()), { ...run, source: source() })
    expect(summary.outcome).toBe("lease_lost")
  })
})

describe("rename-safe offer keys", () => {
  it("reuses a known key when a title is reworded", async () => {
    const knownKey = offerKey(BRAND, "Large pizzas for students", null)
    const { store, records } = makeStore({
      brandContext: vi.fn(async () => ({ brandName: "Pizza Palace", manualOffers: [], knownOffers: [{ offerKey: knownKey, title: "Large pizzas for students" }] })),
    })
    await scanSource(deps(store, okScrape(), okExtract(modelOutput("20% off large pizzas for students"))), { ...run, source: source() })
    expect(records[0].candidates[0].offer_key).toBe(knownKey)
  })

  it("does not merge unrelated offers or reuse one key twice", () => {
    const known = [{ offerKey: "a".repeat(64), title: "Large pizzas for students" }]
    const base = { contentHash: "c".repeat(64), evidence: {} }
    const extracted = (title: string) => ({
      title, deal_label: null, description: null, discount_percent: null, promotional_price: null, voucher_code: null,
      starts_on: null, ends_on: null, terms: null, location_restrictions: null, eligible_customers: null,
      redemption_method: null, redemption_url: null, unsupported_fields: [], missing_fields: [],
    })
    const out = reconcileOfferKeys(
      [
        { ...base, offerKey: "b".repeat(64), extracted: extracted("Large pizzas for students") },
        { ...base, offerKey: "d".repeat(64), extracted: extracted("Students large pizzas") },
        { ...base, offerKey: "e".repeat(64), extracted: extracted("Free garlic bread with pasta") },
      ],
      known,
    )
    expect(out.map((c) => c.offerKey)).toEqual(["a".repeat(64), "d".repeat(64), "e".repeat(64)])
  })
})
