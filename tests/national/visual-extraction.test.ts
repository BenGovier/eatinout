import { describe, expect, it, vi } from "vitest"
import sharp from "sharp"
import { scanSource, type PipelineDeps, type ScanSource, type ScanStore, type RecordExtractionInput } from "@/lib/national/automation/scan-pipeline"
import type { ScrapeOutcome } from "@/lib/national/automation/firecrawl"
import type { ExtractOutcome } from "@/lib/national/automation/openai"
import {
  downloadAnalysisImage,
  parseTranscriptions,
  sha256Buffer,
  supabaseTranscriptionStore,
  transcriptionKey,
  type TranscriptionStore,
} from "@/lib/national/automation/visual-extraction"

const BRAND = "11111111-1111-4111-8111-111111111111"
const PAGE = [
  "# Pizza Palace offers",
  "Discover our latest promotions and seasonal favourites at restaurants across the UK.",
  "Book a table online or order for delivery. See the banners below for current deals.",
  "Our menu features freshly made dough, classic toppings and vegetarian options for everyone.",
].join("\n\n")
const BANNER = "https://cdn.otherhost.example/banners/monday.png"
const IMAGE_TEXT = "2 for £20 on mains every Monday\nAvailable in participating restaurants. T&Cs apply."
const HTML = `<main><h1>Offers</h1><img src="${BANNER}" alt="" width="1200" height="600"></main>`

const nul = { value: null, evidence: null }
const offerOutput = JSON.stringify({
  offers: [
    {
      title: { value: "2 for £20 on mains every Monday", evidence: "2 for £20 on mains every Monday" },
      deal_label: nul,
      description: nul,
      discount_percent: nul,
      promotional_price: { value: "£20", evidence: "2 for £20" },
      voucher_code: nul,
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
const noOffers = JSON.stringify({ offers: [] })

let pngCache: Buffer | null = null
async function bannerPng(): Promise<Buffer> {
  pngCache ??= await sharp({ create: { width: 1200, height: 600, channels: 3, background: { r: 200, g: 30, b: 30 } } }).png().toBuffer()
  return pngCache
}

function source(): ScanSource {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    brand_id: BRAND,
    url: "https://pizzapalace.example/offers",
    allowed_host: "pizzapalace.example",
    verified_at: "2026-12-01T00:00:00Z",
    last_extracted_content_hash: null,
    last_extraction_status: null,
  }
}

function makeStore() {
  const records: RecordExtractionInput[] = []
  let n = 0
  const store: ScanStore = {
    reserve: vi.fn(async (input) => ({ allowed: true, result: "reserved" as const, usageId: `${input.provider}-${++n}` })),
    authorize: vi.fn(async () => ({ allowed: true, result: "authorized" as const })),
    settle: vi.fn(async () => "ok" as const),
    brandContext: vi.fn(async () => ({ brandName: "Pizza Palace", manualOffers: [], knownOffers: [] })),
    recordExtraction: vi.fn(async (input) => {
      records.push(input)
      return { result: "ok", sourceScanId: "scan-1", candidatesNew: input.candidates.length, candidatesChanged: 0, candidatesDuplicate: 0 }
    }),
  }
  return { store, records }
}

const pageScrape = (html: string | null = HTML): ScrapeOutcome => ({
  kind: "ok",
  credits: 1,
  markdown: PAGE,
  finalUrl: "https://pizzapalace.example/offers",
  siteStatus: 200,
  title: "Offers",
  html,
  rawHtml: html,
  ogImage: null,
})

const ok = (content: string): ExtractOutcome => ({ kind: "ok", inputTokens: 900, outputTokens: 120, content, refusal: false, truncated: false })
const readings = (...texts: string[]) => JSON.stringify({ images: texts.map((text, i) => ({ index: i + 1, readable: text.length > 0, text })) })

type Options = {
  html?: string | null
  bannerAvailable?: boolean
  screenshot?: ScrapeOutcome | null
  screenshotText?: string
  textOutput?: (user: string) => string
  transcriptions?: TranscriptionStore | null
  resolve?: (host: string) => Promise<string[]>
}

async function setup(options: Options = {}) {
  const { store, records } = makeStore()
  const png = new Uint8Array(await bannerPng())
  const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url === BANNER && options.bannerAvailable !== false) return new Response(png, { status: 200, headers: { "content-type": "image/png" } })
    if (url.startsWith("https://shots.firecrawl.example/")) return new Response(png, { status: 200, headers: { "content-type": "image/png" } })
    return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } })
  })
  const scrapeFn = vi.fn(async (input: { screenshot?: boolean }) => {
    if (input.screenshot) {
      return (
        options.screenshot ?? {
          ...pageScrape(null),
          screenshotUrl: "https://shots.firecrawl.example/page.png",
        }
      )
    }
    return pageScrape(options.html === undefined ? HTML : options.html)
  })
  const extractFn = vi.fn(async (input: { user: string; images?: string[] }) => {
    if (input.images && input.images.length > 0) {
      const isScreenshot = input.user.includes("#screenshot")
      return ok(readings(...input.images.map(() => (isScreenshot ? options.screenshotText ?? IMAGE_TEXT : IMAGE_TEXT))))
    }
    return ok(options.textOutput ? options.textOutput(input.user) : input.user.includes("2 for £20") ? offerOutput : noOffers)
  })
  const deps: PipelineDeps = {
    store,
    scrape: scrapeFn as unknown as PipelineDeps["scrape"],
    extract: extractFn as unknown as PipelineDeps["extract"],
    resolve: options.resolve ?? (async () => ["93.184.216.34"]),
    config: {
      firecrawlApiKey: "fc-test-key-123",
      openaiApiKey: "sk-test-key-123",
      openaiModel: "gpt-4o-mini",
      firecrawlPencePerCredit: 1,
      openaiInputPencePerMillion: 15,
      openaiOutputPencePerMillion: 60,
    },
    limits: { maxInputTokensPerExtraction: 12000, maxOutputTokensPerExtraction: 1500 },
    visual: { fetch: fetchFn as unknown as typeof fetch, transcriptions: options.transcriptions ?? null },
  }
  return { deps, store, records, fetchFn, scrapeFn, extractFn }
}

const run = { runId: "run-1", leaseOwner: "worker-1" }
const screenshotRequested = (scrapeFn: ReturnType<typeof vi.fn>) =>
  scrapeFn.mock.calls.some(([input]) => (input as { screenshot?: boolean }).screenshot === true)

describe("visual offer extraction", () => {
  it("finds an offer shown only in promotional artwork, with evidence from the image text", async () => {
    const { deps, records, extractFn } = await setup()
    const summary = await scanSource(deps, { ...run, source: source() })
    expect(summary.outcome).toBe("recorded")
    const visionCalls = extractFn.mock.calls.filter(([input]) => (input.images?.length ?? 0) > 0)
    expect(visionCalls).toHaveLength(1)
    expect(records[0].candidates).toHaveLength(1)
    expect(records[0].candidates[0].evidence.title).toBe("2 for £20 on mains every Monday")
  })

  it("reads images on a host other than the brand's, without image reuse permission or approved image hosts", async () => {
    const { deps, fetchFn } = await setup()
    await scanSource(deps, { ...run, source: source() })
    expect(fetchFn.mock.calls.map(([url]) => String(url))).toContain(BANNER)
  })

  it("leaves pages without promotional images exactly as text-only extraction", async () => {
    const { deps, records, extractFn, scrapeFn } = await setup({ html: "<main><h1>Offers</h1></main>", textOutput: () => noOffers })
    await scanSource(deps, { ...run, source: source() })
    // Only the screenshot fallback is read; no page image is analysed.
    expect(extractFn.mock.calls.every(([input]) => !input.images?.length || input.user.includes("#screenshot"))).toBe(true)
    expect(records[0].candidates).toHaveLength(0)
    // No offers anywhere: one screenshot fallback is tried in case the markup hides artwork.
    expect(screenshotRequested(scrapeFn)).toBe(true)
  })

  it("falls back to a screenshot when an individual promotional image cannot be downloaded", async () => {
    const { deps, records, scrapeFn, extractFn } = await setup({ bannerAvailable: false })
    await scanSource(deps, { ...run, source: source() })
    expect(screenshotRequested(scrapeFn)).toBe(true)
    const screenshotReads = extractFn.mock.calls.filter(([input]) => input.user.includes("#screenshot"))
    expect(screenshotReads.length).toBeGreaterThan(0)
    expect(records[0].candidates).toHaveLength(1)
  })

  it("never withdraws existing offers when promotional imagery could not be fully read", async () => {
    const { deps } = await setup({
      bannerAvailable: false,
      screenshot: { kind: "not_charged", reason: "provider_error", httpStatus: 500 } as unknown as ScrapeOutcome,
    })
    const onCheck = vi.fn(async () => 0)
    const summary = await scanSource(deps, { ...run, source: source(), onCheck } as Parameters<typeof scanSource>[1])
    expect(onCheck).not.toHaveBeenCalled()
    expect(summary.withdrawn ?? 0).toBe(0)
  })

  it("still runs the withdrawal check when every image was read", async () => {
    const { deps } = await setup()
    const onCheck = vi.fn(async () => 0)
    await scanSource(deps, { ...run, source: source(), onCheck } as Parameters<typeof scanSource>[1])
    expect(onCheck).toHaveBeenCalledTimes(1)
  })

  it("reuses a cached reading of unchanged artwork at no AI cost", async () => {
    const png = await bannerPng()
    const key = transcriptionKey(sha256Buffer(png), "gpt-4o-mini")
    const cache: TranscriptionStore = {
      load: vi.fn(async () => new Map([[key, { readable: true, text: IMAGE_TEXT }]])),
      save: vi.fn(async () => {}),
    }
    const { deps, records, extractFn } = await setup({ transcriptions: cache })
    await scanSource(deps, { ...run, source: source() })
    expect(extractFn.mock.calls.filter(([input]) => (input.images?.length ?? 0) > 0)).toHaveLength(0)
    expect(records[0].candidates).toHaveLength(1)
  })

  it("rejects image text that the model did not actually see (evidence must be quoted)", async () => {
    const invented = offerOutput.replaceAll("2 for £20 on mains every Monday", "3 for £10 on mains every day")
    const { deps, records } = await setup({ textOutput: () => invented })
    await scanSource(deps, { ...run, source: source() })
    expect(records[0].candidates).toHaveLength(0)
  })
})

describe("analysis image download safety", () => {
  it("refuses private addresses before dispatch", async () => {
    const fetchFn = vi.fn()
    const result = await downloadAnalysisImage(BANNER, { fetch: fetchFn as unknown as typeof fetch, resolve: async () => ["10.0.0.5"] })
    expect(result).toBeNull()
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it("refuses plain http and non-image responses", async () => {
    const fetchFn = vi.fn(async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }))
    const resolve = async () => ["93.184.216.34"]
    expect(await downloadAnalysisImage("http://cdn.otherhost.example/a.png", { fetch: fetchFn as unknown as typeof fetch, resolve })).toBeNull()
    expect(await downloadAnalysisImage(BANNER, { fetch: fetchFn as unknown as typeof fetch, resolve })).toBeNull()
  })
})

describe("transcription parsing and cache", () => {
  it("marks images the model did not report as unread, and rejects malformed output", () => {
    expect(parseTranscriptions(readings("a"), 2)).toEqual([{ readable: true, text: "a" }, null])
    expect(parseTranscriptions("not json", 1)).toBeNull()
    expect(parseTranscriptions(readings("hello"), 1)?.[0]).toEqual({ readable: true, text: "hello" })
  })

  it("degrades to an empty cache when the table is unavailable", async () => {
    const db = { from: () => { throw new Error("relation does not exist") } }
    const cache = supabaseTranscriptionStore(db)
    expect((await cache.load(["k"])).size).toBe(0)
    await expect(cache.save([{ key: "k", contentSha256: "a".repeat(64), model: "m", readable: true, text: "t" }])).resolves.toBeUndefined()
  })
})
