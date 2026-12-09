import { FIRECRAWL_MAX_RESPONSE_BYTES, FIRECRAWL_TIMEOUT_MS, readBounded } from "./provider-config"

/**
 * Outcome of one Firecrawl request, classified only by what is actually known about billing.
 *   ok           the provider answered; credits are what it reports it charged.
 *   not_charged  HTTP 401: the request was not authenticated, so there is no account it could be billed to.
 *                Settled as committed with zero cost and zero credits (a dispatched reservation cannot be released).
 *   unknown      everything else that is not a success, including 402, 429, other 4xx, 5xx, timeouts, network
 *                errors and malformed bodies. There is no documented guarantee these are free, so the
 *                reservation stays counted at its estimate until the real charge is reconciled.
 */
export type ScrapeOutcome =
  | {
      kind: "ok"
      credits: number
      markdown: string
      finalUrl: string | null
      siteStatus: number | null
      title: string | null
      /** Main-content HTML, used only for official image discovery. Optional so older fixtures stay valid. */
      html?: string | null
      /** Full unfiltered page HTML, used only for official image discovery (never for extraction). */
      rawHtml?: string | null
      /** The page's own og:image share image, when declared. */
      ogImage?: string | null
      /** Provider-hosted full-page screenshot URL; only present when a screenshot was requested. */
      screenshotUrl?: string | null
    }
  | { kind: "not_charged"; code: "provider_auth"; httpStatus: 401 }
  | {
      kind: "unknown"
      code: "provider_payment" | "rate_limited" | "provider_rejected" | "provider_timeout" | "provider_unavailable" | "provider_invalid_response"
      httpStatus: number | null
    }

/**
 * `screenshot`: fallback request for visual offer extraction. Returns markdown plus a full-page screenshot only;
 * it is never used for the regular scan.
 */
export type ScrapeFn = (input: { url: string; apiKey: string; signal?: AbortSignal; screenshot?: boolean }) => Promise<ScrapeOutcome>

const ENDPOINT = "https://api.firecrawl.dev/v2/scrape"

/**
 * Basic single-page scrape: markdown plus main-content HTML, main content only, no crawling, no JSON/AI extraction,
 * no PDF parsing, fresh fetch. Both formats are base formats in the same request (no extra credits). The HTML is
 * used only to find official promotional images; extraction and change detection still read the markdown alone.
 * Our own fetch with one attempt and a hard timeout; there are no SDK retries.
 */
export const firecrawlScrape: ScrapeFn = async ({ url, apiKey, signal, screenshot }) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FIRECRAWL_TIMEOUT_MS)
  signal?.addEventListener("abort", () => controller.abort(), { once: true })
  let res: Response
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        url,
        // onlyMainContent strips nav, header and footer from markdown/html, where hero and carousel artwork often
        // sits. rawHtml is the unfiltered page and is read only by image discovery; extraction keeps the markdown.
        formats: screenshot ? ["markdown", { type: "screenshot", fullPage: true }] : ["markdown", "html", "rawHtml"],
        onlyMainContent: !screenshot,
        maxAge: 0,
        storeInCache: false,
        blockAds: true,
        removeBase64Images: true,
        proxy: "basic",
        parsers: [],
        timeout: FIRECRAWL_TIMEOUT_MS - 5_000,
      }),
      signal: controller.signal,
      cache: "no-store",
      redirect: "error",
    })
  } catch {
    clearTimeout(timer)
    return { kind: "unknown", code: controller.signal.aborted ? "provider_timeout" : "provider_unavailable", httpStatus: null }
  }
  try {
    return await interpretFirecrawlResponse(res)
  } finally {
    clearTimeout(timer)
  }
}

export async function interpretFirecrawlResponse(res: Response): Promise<ScrapeOutcome> {
  if (res.status === 401) return { kind: "not_charged", code: "provider_auth", httpStatus: 401 }
  if (res.status === 402) return { kind: "unknown", code: "provider_payment", httpStatus: res.status }
  if (res.status === 429) return { kind: "unknown", code: "rate_limited", httpStatus: res.status }
  if (res.status >= 400 && res.status < 500) return { kind: "unknown", code: "provider_rejected", httpStatus: res.status }
  if (res.status >= 500 || res.status < 200 || res.status >= 300) {
    return { kind: "unknown", code: "provider_unavailable", httpStatus: res.status }
  }

  const text = await readBounded(res, FIRECRAWL_MAX_RESPONSE_BYTES).catch(() => null)
  if (text === null) return { kind: "unknown", code: "provider_invalid_response", httpStatus: res.status }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return { kind: "unknown", code: "provider_invalid_response", httpStatus: res.status }
  }
  const data = (body as { data?: Record<string, unknown> })?.data
  const metadata = (data?.metadata ?? {}) as Record<string, unknown>
  if (!data || typeof data.markdown !== "string") {
    return { kind: "unknown", code: "provider_invalid_response", httpStatus: res.status }
  }
  const reported = Number(metadata.creditsUsed ?? (body as { creditsUsed?: unknown }).creditsUsed)
  const credits = Number.isInteger(reported) && reported >= 0 && reported <= 1000 ? reported : 1
  const statusCode = Number(metadata.statusCode)
  const finalUrl = typeof metadata.url === "string" ? metadata.url : typeof metadata.sourceURL === "string" ? metadata.sourceURL : null
  return {
    kind: "ok",
    credits,
    markdown: data.markdown,
    finalUrl,
    siteStatus: Number.isInteger(statusCode) && statusCode >= 100 && statusCode <= 599 ? statusCode : null,
    title: typeof metadata.title === "string" ? metadata.title.slice(0, 300) : null,
    html: typeof data.html === "string" ? data.html : null,
    rawHtml: typeof data.rawHtml === "string" ? data.rawHtml : null,
    ogImage: firstString(metadata.ogImage) ?? firstString(metadata["og:image"]),
    screenshotUrl: firstString(data.screenshot),
  }
}

function firstString(value: unknown): string | null {
  const first = Array.isArray(value) ? value[0] : value
  return typeof first === "string" && first.trim() && first.length <= 2000 ? first.trim() : null
}
