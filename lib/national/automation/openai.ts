import { OPENAI_MAX_RESPONSE_BYTES, OPENAI_TIMEOUT_MS, readBounded } from "./provider-config"

/**
 * Outcome of one OpenAI request.
 *   ok        the model answered; tokens are the provider-reported usage (billed even if the output is invalid).
 *   rejected  refused before generation (auth, quota, rate limit, bad request): not billed.
 *   unknown   timeout, network error or 5xx: billing unknown, leave the reservation at its estimate.
 */
export type ExtractOutcome =
  | { kind: "ok"; inputTokens: number; outputTokens: number; content: string | null; refusal: boolean; truncated: boolean }
  | { kind: "rejected"; code: "provider_auth" | "provider_payment" | "rate_limited" | "provider_rejected"; httpStatus: number }
  | { kind: "unknown"; code: "provider_timeout" | "provider_unavailable" | "provider_invalid_response"; httpStatus: number | null }

export type ExtractFn = (input: {
  apiKey: string
  model: string
  system: string
  user: string
  schema: Record<string, unknown>
  maxOutputTokens: number
  signal?: AbortSignal
}) => Promise<ExtractOutcome>

const ENDPOINT = "https://api.openai.com/v1/chat/completions"

/** Direct Chat Completions call with strict Structured Outputs. One attempt, no retries, not stored by OpenAI. */
export const openaiExtract: ExtractFn = async ({ apiKey, model, system, user, schema, maxOutputTokens, signal }) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), OPENAI_TIMEOUT_MS)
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
          { role: "user", content: user },
        ],
        response_format: { type: "json_schema", json_schema: { name: "national_offer_extraction", strict: true, schema } },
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
  if (res.status === 401 || res.status === 403) return { kind: "rejected", code: "provider_auth", httpStatus: res.status }
  if (res.status === 429) {
    const text = await readBounded(res, 20_000).catch(() => null)
    const quota = text ? /insufficient_quota/.test(text) : false
    return { kind: "rejected", code: quota ? "provider_payment" : "rate_limited", httpStatus: res.status }
  }
  if (res.status >= 400 && res.status < 500) return { kind: "rejected", code: "provider_rejected", httpStatus: res.status }
  if (res.status >= 500) return { kind: "unknown", code: "provider_unavailable", httpStatus: res.status }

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
