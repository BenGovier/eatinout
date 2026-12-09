import {
  OPENAI_MAX_RESPONSE_BYTES,
  OPENAI_MAX_TIMEOUT_MS,
  OPENAI_TIMEOUT_MS,
  OPENAI_TIMEOUT_MS_PER_OUTPUT_TOKEN,
  readBounded,
} from "./provider-config"

/**
 * Outcome of one OpenAI request, classified only by what is actually known about billing.
 *   ok           the model answered; tokens are the provider-reported usage (billed even if the output is invalid).
 *   not_charged  HTTP 401: unauthenticated, so there is no account it could be billed to. Settled as committed at zero.
 *   unknown      everything else (429 including insufficient_quota, other 4xx, 5xx, timeout, network, bad body).
 *                No documented guarantee these are free, so the reservation stays counted at its estimate.
 * This is a direct fetch with no SDK, so there are no automatic retries.
 */
export type ExtractOutcome =
  | { kind: "ok"; inputTokens: number; outputTokens: number; content: string | null; refusal: boolean; truncated: boolean }
  | { kind: "not_charged"; code: "provider_auth"; httpStatus: 401 }
  | {
      kind: "unknown"
      code: "provider_payment" | "rate_limited" | "provider_rejected" | "provider_timeout" | "provider_unavailable" | "provider_invalid_response"
      httpStatus: number | null
    }

export type ExtractFn = (input: {
  apiKey: string
  model: string
  system: string
  user: string
  schema: Record<string, unknown>
  maxOutputTokens: number
  /** Inline image data URLs (data:image/jpeg;base64,...) sent after the text, in order. */
  images?: string[]
  /** Structured Outputs schema name; defaults to the offer extraction schema name. */
  schemaName?: string
  signal?: AbortSignal
}) => Promise<ExtractOutcome>

const ENDPOINT = "https://api.openai.com/v1/chat/completions"

/** Direct Chat Completions call with strict Structured Outputs. One attempt, no retries, not stored by OpenAI. */
export const openaiExtract: ExtractFn = async ({ apiKey, model, system, user, schema, maxOutputTokens, images, schemaName, signal }) => {
  const userContent =
    images && images.length > 0
      ? [
          { type: "text", text: user },
          ...images.map((url) => ({ type: "image_url", image_url: { url, detail: "high" } })),
        ]
      : user
  const controller = new AbortController()
  const timeoutMs = Math.min(
    OPENAI_MAX_TIMEOUT_MS,
    Math.max(OPENAI_TIMEOUT_MS, maxOutputTokens * OPENAI_TIMEOUT_MS_PER_OUTPUT_TOKEN),
  )
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  signal?.addEventListener("abort", () => controller.abort(), { once: true })
  let res: Response
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        store: false,
        temperature: 0,
        max_completion_tokens: maxOutputTokens,
        messages: [
          { role: "system", content: system },
          { role: "user", content: userContent },
        ],
        response_format: { type: "json_schema", json_schema: { name: schemaName ?? "national_offer_extraction", strict: true, schema } },
      }),
      signal: controller.signal,
      cache: "no-store",
    })
  } catch {
    clearTimeout(timer)
    return { kind: "unknown", code: controller.signal.aborted ? "provider_timeout" : "provider_unavailable", httpStatus: null }
  }
  try {
    return await interpretOpenAiResponse(res)
  } finally {
    clearTimeout(timer)
  }
}

export async function interpretOpenAiResponse(res: Response): Promise<ExtractOutcome> {
  if (res.status === 401) return { kind: "not_charged", code: "provider_auth", httpStatus: 401 }
  if (res.status === 429) {
    const text = await readBounded(res, 20_000).catch(() => null)
    const quota = text ? /insufficient_quota/.test(text) : false
    return { kind: "unknown", code: quota ? "provider_payment" : "rate_limited", httpStatus: res.status }
  }
  if (res.status >= 400 && res.status < 500) return { kind: "unknown", code: "provider_rejected", httpStatus: res.status }
  if (res.status >= 500 || res.status < 200 || res.status >= 300) {
    return { kind: "unknown", code: "provider_unavailable", httpStatus: res.status }
  }

  const text = await readBounded(res, OPENAI_MAX_RESPONSE_BYTES).catch(() => null)
  if (text === null) return { kind: "unknown", code: "provider_invalid_response", httpStatus: res.status }
  let body: {
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown }
    choices?: { finish_reason?: string; message?: { content?: unknown; refusal?: unknown } }[]
  }
  try {
    body = JSON.parse(text)
  } catch {
    return { kind: "unknown", code: "provider_invalid_response", httpStatus: res.status }
  }
  const inputTokens = Number(body.usage?.prompt_tokens)
  const outputTokens = Number(body.usage?.completion_tokens)
  if (!Number.isInteger(inputTokens) || !Number.isInteger(outputTokens) || inputTokens < 0 || outputTokens < 0) {
    return { kind: "unknown", code: "provider_invalid_response", httpStatus: res.status }
  }
  const choice = body.choices?.[0]
  const content = typeof choice?.message?.content === "string" ? choice.message.content : null
  return {
    kind: "ok",
    inputTokens,
    outputTokens,
    content,
    refusal: typeof choice?.message?.refusal === "string" && choice.message.refusal.length > 0,
    truncated: choice?.finish_reason === "length",
  }
}
