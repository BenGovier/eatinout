/**
 * Server-side provider configuration and pricing assumptions. Every value can be overridden by an environment
 * variable; none of them is a secret except the two API keys, which are only ever read here, on the server.
 *
 * Pricing assumptions. These are ESTIMATES, not guaranteed upper bounds: provider prices, plans and exchange
 * rates change, and a real charge can exceed the reservation. Settlement records the actual charge and flags
 * any overrun, and later reservations count actual spend, so an overrun still blocks further requests.
 * Values are rounded up and USD prices are treated as pence:
 *   Firecrawl  basic /v2/scrape of one page, markdown only, no JSON/AI mode, no PDF parsing = 1 credit.
 *              Credit cost assumed 1p (Hobby is ~0.53p/credit). Reservation per scrape: 5 credits.
 *   OpenAI     default model gpt-4o-mini (Structured Outputs supported).
 *              $0.15 per 1M input tokens and $0.60 per 1M output tokens, assumed 15p and 60p.
 * These figures are estimates for budget control only, never invoices.
 */
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini"
export const FIRECRAWL_CREDITS_RESERVED_PER_SCRAPE = 5
export const FIRECRAWL_TIMEOUT_MS = 45_000
/** Sized for markdown + main-content HTML + raw HTML in one response; a larger page fails as provider_invalid_response. */
export const FIRECRAWL_MAX_RESPONSE_BYTES = 10_000_000
export const OPENAI_TIMEOUT_MS = 60_000
/**
 * Ceiling for one OpenAI call. Structured output streams at roughly 70-100 tokens/s, so a large offer list with the
 * 8,000-token output cap cannot finish inside 60s; the per-call timeout scales with the output cap up to this value.
 */
export const OPENAI_MAX_TIMEOUT_MS = 120_000
export const OPENAI_TIMEOUT_MS_PER_OUTPUT_TOKEN = 15
export const OPENAI_MAX_RESPONSE_BYTES = 1_000_000

export type ProviderConfig = {
  firecrawlApiKey: string | null
  openaiApiKey: string | null
  openaiModel: string
  firecrawlPencePerCredit: number
  openaiInputPencePerMillion: number
  openaiOutputPencePerMillion: number
}

function positiveNumber(raw: string | undefined, fallback: number, max: number): number {
  const value = raw === undefined ? Number.NaN : Number(raw)
  return Number.isFinite(value) && value > 0 && value <= max ? value : fallback
}

function key(raw: string | undefined): string | null {
  const value = raw?.trim()
  return value && value.length >= 10 ? value : null
}

export function providerConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  const model = env.NATIONAL_OPENAI_MODEL?.trim()
  return {
    firecrawlApiKey: key(env.FIRECRAWL_API_KEY),
    openaiApiKey: key(env.OPENAI_API_KEY),
    openaiModel: model && /^[a-zA-Z0-9._:-]{3,80}$/.test(model) ? model : DEFAULT_OPENAI_MODEL,
    firecrawlPencePerCredit: positiveNumber(env.NATIONAL_FIRECRAWL_PENCE_PER_CREDIT, 1, 100),
    openaiInputPencePerMillion: positiveNumber(env.NATIONAL_OPENAI_INPUT_PENCE_PER_MILLION, 15, 10_000),
    openaiOutputPencePerMillion: positiveNumber(env.NATIONAL_OPENAI_OUTPUT_PENCE_PER_MILLION, 60, 10_000),
  }
}

export function firecrawlCostPence(config: ProviderConfig, credits: number): number {
  return Math.ceil(Math.max(0, credits) * config.firecrawlPencePerCredit)
}

export function openaiCostPence(config: ProviderConfig, inputTokens: number, outputTokens: number): number {
  return Math.ceil(
    (Math.max(0, inputTokens) * config.openaiInputPencePerMillion +
      Math.max(0, outputTokens) * config.openaiOutputPencePerMillion) /
      1_000_000,
  )
}

/** Conservative token estimate for text: about 3 characters per token (real English averages ~4). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3)
}

/** Reads a response body, refusing anything larger than maxBytes. */
export async function readBounded(res: Response, maxBytes: number): Promise<string | null> {
  const declared = Number(res.headers.get("content-length") ?? "0")
  if (declared > maxBytes) return null
  if (!res.body) return await res.text()
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))))
}
