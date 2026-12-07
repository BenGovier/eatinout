import { FIRECRAWL_MAX_RESPONSE_BYTES, FIRECRAWL_TIMEOUT_MS, readBounded } from "./provider-config"

/**
 * Outcome of one Firecrawl request.
 *   ok        the provider answered; credits are what it reports it charged (1 for a basic scrape).
 *   rejected  the provider refused before doing billable work (auth, payment, rate limit, bad request).
 *   unknown   the request may or may not have been billed (timeout, network error, provider 5xx).
 *             The caller must leave the budget reservation counted at its estimate.
 */
export type ScrapeOutcome =
  | { kind: "ok"; credits: number; markdown: string; finalUrl: string | null; siteStatus: number | null; title: string | null }
  | { kind: "rejected"; code: "provider_auth" | "provider_payment" | "rate_limited" | "provider_rejected"; httpStatus: number }
  | { kind: "unknown"; code: "provider_timeout" | "provider_unavailable" | "provider_invalid_response"; httpStatus: number | null }

export type ScrapeFn = (input: { url: string; apiKey: string; signal?: AbortSignal }) => Promise<ScrapeOutcome>

const ENDPOINT = "https://api.firecrawl.dev/v2/scrape"

/**
 * Basic single-page scrape: markdown only, main content only, no crawling, no JSON/AI extraction, no PDF
 * parsing, fresh fetch. Our own fetch with one attempt and a hard timeout; there are no SDK retries.
 */
export const firecrawlScrape: ScrapeFn = async ({ url, apiKey, signal }) => {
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
        formats: ["markdown"],
        onlyMainContent: true,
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
  if (res.status === 401 || res.status === 403) return { kind: "rejected", code: "provider_auth", httpStatus: res.status }
  if (res.status === 402) return { kind: "rejected", code: "provider_payment", httpStatus: res.status }
  if (res.status === 429) return { kind: "rejected", code: "rate_limited", httpStatus: res.status }
  if (res.status >= 400 && res.status < 500) return { kind: "rejected", code: "provider_rejected", httpStatus: res.status }
  if (res.status >= 500) return { kind: "unknown", code: "provider_unavailable", httpStatus: res.status }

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
  }
}
