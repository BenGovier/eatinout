import { describe, expect, it, vi } from "vitest"
import {
  assignTermsPages,
  findTermsLinks,
  ownedTermsText,
  parseOfferDate,
  type TermsPage,
  type VerifiedCandidate,
} from "@/lib/national/automation/extraction"
import { assessDates, hasExpired, londonInstant } from "@/lib/national/automation/date-readiness"
import { prepareExtractionContent, scanSource, withPreviousDates, type PipelineDeps, type ScanStore } from "@/lib/national/automation/scan-pipeline"
import { contentFingerprint, normaliseContent } from "@/lib/national/automation/fingerprint"
import type { ScrapeOutcome } from "@/lib/national/automation/firecrawl"

const NOW = new Date("2026-12-08T12:00:00Z")
const HOST = "pizzaexpress.example"
const PAGE_URL = `https://${HOST}/offers`

const OFFERS_PAGE = [
  "# Offers",
  "## Christmas Starter and Main",
  "Enjoy a festive starter and main for £20 at participating restaurants this Christmas season.",
  `[T&Cs apply](https://${HOST}/terms/christmas-starter-main)`,
  "## Kids Eat Free",
  "Kids eat free with every adult main ordered at participating restaurants on weekdays.",
  `[T&Cs apply](https://${HOST}/terms/kids-eat-free)`,
  `[Privacy policy](https://${HOST}/privacy-policy)`,
].join("\n\n")

const page = (url: string, context: string, markdown: string | null = null): TermsPage => ({
  url,
  linkText: "T&Cs apply",
  context,
  status: markdown ? "read" : "unavailable",
  markdown,
  truncated: false,
})

describe("UK date parsing", () => {
  it("reads ordinal, named-month and day-first numeric dates", () => {
    expect(parseOfferDate("3rd November 2026")).toBe("2026-11-03")
    expect(parseOfferDate("4th January 2027")).toBe("2027-01-04")
    expect(parseOfferDate("Sunday 4th January 2027")).toBe("2027-01-04")
    expect(parseOfferDate("03/11/2026")).toBe("2026-11-03")
    expect(parseOfferDate("31/02/2027")).toBeNull()
  })

  it("runs a date-only expiry to the end of that day in London", () => {
    expect(londonInstant("2027-01-04", "23:59:59")).toBe("2027-01-04T23:59:59.000Z")
    expect(londonInstant("2027-07-01", "00:00:00")).toBe("2027-06-30T23:00:00.000Z")
    expect(hasExpired("2026-12-08", NOW)).toBe(false)
    expect(hasExpired("2026-12-07", NOW)).toBe(true)
  })
})

describe("promotion terms discovery", () => {
  it("follows each promotion's own terms link and never site-wide policies", () => {
    const links = findTermsLinks(OFFERS_PAGE, PAGE_URL, HOST)
    const urls = links.map((link) => link.url)
    expect(urls).toContain(`https://${HOST}/terms/christmas-starter-main`)
    expect(urls).toContain(`https://${HOST}/terms/kids-eat-free`)
    expect(urls.some((url) => url.includes("privacy"))).toBe(false)
  })

  it("assigns each terms page to its own promotion on a multi-offer page", () => {
    const titles = ["Christmas Starter and Main for £20", "Kids Eat Free"]
    const assigned = assignTermsPages(titles, [
      page(`https://${HOST}/terms/christmas-starter-main`, "Christmas Starter and Main festive starter"),
      page(`https://${HOST}/terms/kids-eat-free`, "Kids Eat Free adult main"),
    ])
    expect(assigned).toEqual([[0], [1]])
  })

  it("does not attach an unidentifiable terms page to any promotion", () => {
    const titles = ["Christmas Starter and Main", "Kids Eat Free"]
    expect(assignTermsPages(titles, [page(`https://${HOST}/terms/a1`, "T&Cs apply")])).toEqual([[]])
  })

  it("keeps only a promotion's own sections of a shared terms page", () => {
    const titles = ["Christmas Starter and Main", "Kids Eat Free"]
    const shared = [
      "# Promotion terms",
      "These general terms apply to all promotions.",
      "## Christmas Starter and Main",
      "Valid from 3rd November 2026 until 4th January 2027.",
      "## Kids Eat Free",
      "Valid until 31st March 2027.",
    ].join("\n")
    const christmas = ownedTermsText(shared, 0, titles)
    expect(christmas).toContain("4th January 2027")
    expect(christmas).toContain("general terms")
    expect(christmas).not.toContain("31st March 2027")
  })

  it("keeps terms in the model input even when the offer page is long", () => {
    const longMain = "Offer text. ".repeat(5000)
    const content = prepareExtractionContent(longMain, [page(`https://${HOST}/terms/x`, "x", "Offer ends 4th January 2027.")], 20_000)
    expect(content.length).toBeLessThanOrEqual(20_000 + 500)
    expect(content).toContain("Offer ends 4th January 2027.")
  })
})

describe("date readiness", () => {
  it("passes a verified future expiry", () => {
    const result = assessDates({ starts_on: "2026-11-03", ends_on: "2027-01-04", terms_status: "read" }, NOW)
    expect(result.status).toBe("verified")
    expect(result.blockers).toEqual([])
  })

  it("never treats a missing expiry as open-ended", () => {
    const result = assessDates({ terms_status: "read" }, NOW)
    expect(result.status).toBe("not_established")
    expect(result.blockers.length).toBeGreaterThan(0)
  })

  it("holds back offers stated as open-ended until lifecycle monitoring exists", () => {
    const result = assessDates({ open_ended: true, terms_status: "read" }, NOW)
    expect(result.status).toBe("open_ended")
    expect(result.blockers).toContain("open_ended_requires_monitoring")
  })

  it("requires reconfirmation when a previously verified expiry is missing", () => {
    const result = assessDates({ previous_ends_on: "2027-01-04", terms_status: "read" }, NOW)
    expect(result.status).toBe("reconfirmation_required")
    expect(result.previousEndsOn).toBe("2027-01-04")
  })

  it("requires review when the expiry changes", () => {
    const result = assessDates({ ends_on: "2027-02-01", previous_ends_on: "2027-01-04" }, NOW)
    expect(result.status).toBe("changed")
    expect(result.blockers).toContain("expiry_changed")
  })

  it("blocks expired offers and impossible ranges", () => {
    expect(assessDates({ ends_on: "2026-12-01" }, NOW).status).toBe("expired")
    expect(assessDates({ starts_on: "2027-02-01", ends_on: "2027-01-04" }, NOW).blockers).toContain("expiry_before_start")
  })

  it("blocks when the promotion's terms page could not be read", () => {
    const result = assessDates({ terms_status: "unavailable" }, NOW)
    expect(result.status).toBe("terms_unavailable")
    expect(result.blockers).toContain("terms_page_unavailable")
  })
})

describe("previous verified dates", () => {
  const candidate = (ends_on: string | null) =>
    ({ offerKey: "k".repeat(64), contentHash: "c".repeat(64), evidence: {}, extracted: { title: "Christmas Starter and Main", starts_on: null, ends_on } }) as unknown as VerifiedCandidate

  it("records a previously verified expiry without inventing a new one", () => {
    const out = withPreviousDates(candidate(null), { startsOn: "2026-11-03", endsOn: "2027-01-04", verifiedAt: "2026-12-01T00:00:00Z" } as never)
    const x = out.extracted as Record<string, unknown>
    expect(x.ends_on).toBeNull()
    expect(x.previous_ends_on).toBe("2027-01-04")
    expect(assessDates(x, NOW).status).toBe("reconfirmation_required")
  })

  it("leaves a candidate untouched when there is no previous date", () => {
    const original = candidate("2027-01-04")
    expect(withPreviousDates(original, undefined)).toBe(original)
  })
})

describe("terms-only changes", () => {
  it("re-extracts when only the terms page changed", async () => {
    const terms = "# Christmas Starter and Main terms\n\nOffer valid from 3rd November 2026 until 4th January 2027 at participating restaurants."
    const scrape = vi.fn(async ({ url }: { url: string }): Promise<ScrapeOutcome> => ({
      kind: "ok",
      credits: 1,
      markdown: url.includes("/terms/") ? terms : OFFERS_PAGE,
      finalUrl: url,
      siteStatus: 200,
      title: "Page",
    }))
    const extract = vi.fn(async () => ({ kind: "ok" as const, inputTokens: 100, outputTokens: 10, content: '{"offers":[]}', refusal: false, truncated: false }))
    let n = 0
    const store: ScanStore = {
      reserve: vi.fn(async (input) => ({ allowed: true, result: "reserved" as const, usageId: `${input.provider}-${++n}` })),
      authorize: vi.fn(async () => ({ allowed: true, result: "authorized" as const })),
      settle: vi.fn(async () => "ok" as const),
      brandContext: vi.fn(async () => ({ brandName: "PizzaExpress", manualOffers: [], knownOffers: [] })),
      recordExtraction: vi.fn(async () => ({ result: "ok", sourceScanId: "scan-1", candidatesNew: 0, candidatesChanged: 0, candidatesDuplicate: 0 })),
    }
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
    const mainOnlyHash = contentFingerprint(normaliseContent(OFFERS_PAGE))
    await scanSource(deps, {
      runId: "run-1",
      leaseOwner: "worker-1",
      source: {
        id: "22222222-2222-4222-8222-222222222222",
        brand_id: "11111111-1111-4111-8111-111111111111",
        url: PAGE_URL,
        allowed_host: HOST,
        verified_at: "2026-12-01T00:00:00Z",
        last_extracted_content_hash: mainOnlyHash,
        last_extraction_status: "succeeded",
      },
    })
    expect(scrape.mock.calls.some(([input]) => input.url.includes("/terms/christmas-starter-main"))).toBe(true)
    expect(extract).toHaveBeenCalledOnce()
    const user = (extract.mock.calls[0] as unknown as [{ user: string }])[0].user
    expect(user).toContain("4th January 2027")
  })
})
