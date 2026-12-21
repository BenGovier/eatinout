import { randomUUID } from "node:crypto"
import { Resend } from "resend"
import { MailConfigurationError } from "@/lib/mail/transport"

export const RESEND_FROM = "EatinOut <info@eatinout.com>"

const REQUEST_TIMEOUT_MS = 10_000
const MAX_SEND_ATTEMPTS = 3
const MAX_RETRY_DELAY_MS = 5_000
const DEFAULT_RETRY_DELAY_MS = 500

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:/-]{1,256}$/
const REPLY_TO_ADDRESS_PATTERN = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/
const CUSTOM_HEADER_NAME_PATTERN = /^X-[A-Za-z0-9-]+$/i
const MESSAGE_ID_PATTERN = /^<[^<>\s@]{1,250}@[^<>\s@]{1,250}>$/
const RETRYABLE_ERROR_NAMES = new Set(["rate_limit_exceeded", "concurrent_idempotent_requests"])

export interface ResendMailMessage {
  to: string
  subject: string
  html: string
  replyTo?: { address: string }
  headers?: Record<string, string>
  /** Plain-text alternative. Omitted for existing transactional emails, which stay HTML-only. */
  text?: string
  /** RFC 5322 threading headers for replies. Each value must be a single `<id@host>` Message-ID. */
  threading?: { inReplyTo: string; references: string[] }
  /**
   * Stable key for the event this email represents (e.g. `welcome/<subscriptionId>`). Resend
   * accepts each key once per 24 hours, so repeated deliveries of the same event cannot send
   * twice. Must not contain email addresses or secrets. When omitted, a random key is used so
   * that retries inside this call are still safe.
   */
  idempotencyKey?: string
}

type ResendStage = "validation" | "send"

/** Carries only diagnostic fields that are safe to log: no API key, addresses or message content. */
export class ResendMailError extends Error {
  readonly stage: ResendStage
  readonly status?: number
  readonly code?: string
  readonly attempts?: number
  readonly retryable: boolean

  constructor(details: {
    stage: ResendStage
    status?: number
    code?: string
    attempts?: number
    retryable?: boolean
  }) {
    super(`Resend ${details.stage} failed`)
    this.name = "ResendMailError"
    this.stage = details.stage
    this.status = details.status
    this.code = details.code
    this.attempts = details.attempts
    this.retryable = details.retryable ?? false
  }
}

export function getResendApiKey(): string {
  const apiKey = process.env.RESEND_API_KEY?.trim()

  if (!apiKey) {
    console.error("[mail] Refusing to send email: missing environment variable RESEND_API_KEY")
    throw new MailConfigurationError()
  }

  if (!apiKey.startsWith("re_")) {
    console.error("[mail] Refusing to send email: RESEND_API_KEY is not a Resend API key")
    throw new MailConfigurationError()
  }

  return apiKey
}

let cachedClient: { apiKey: string; client: Resend } | null = null

export function getResendClient(): Resend {
  const apiKey = getResendApiKey()
  if (cachedClient?.apiKey !== apiKey) {
    cachedClient = { apiKey, client: new Resend(apiKey) }
  }
  return cachedClient.client
}

function sanitizeCustomHeaders(headers?: Record<string, string>) {
  if (!headers) return undefined

  const allowed: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (!CUSTOM_HEADER_NAME_PATTERN.test(name) || /[\r\n]/.test(value)) {
      console.warn(`[mail] Dropping header not allowed by Resend transport: ${name}`)
      continue
    }
    allowed[name] = value
  }
  return Object.keys(allowed).length > 0 ? allowed : undefined
}

function validateReplyTo(replyTo?: { address: string }) {
  if (!replyTo) return undefined

  const address = replyTo.address.trim()
  if (address.length > 254 || !REPLY_TO_ADDRESS_PATTERN.test(address)) {
    throw new ResendMailError({ stage: "validation", code: "invalid_reply_to" })
  }
  return address
}

function resolveIdempotencyKey(key?: string) {
  if (key === undefined) return `eatinout/${randomUUID()}`
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new ResendMailError({ stage: "validation", code: "invalid_idempotency_key" })
  }
  return key
}

function buildThreadingHeaders(threading?: ResendMailMessage["threading"]) {
  if (!threading) return undefined

  const ids = [threading.inReplyTo, ...threading.references]
  if (threading.references.length > 20 || ids.some((id) => !MESSAGE_ID_PATTERN.test(id))) {
    throw new ResendMailError({ stage: "validation", code: "invalid_threading_header" })
  }
  return {
    "In-Reply-To": threading.inReplyTo,
    References: (threading.references.length > 0 ? threading.references : [threading.inReplyTo]).join(" "),
  }
}

export function buildResendPayload(message: ResendMailMessage) {
  const customHeaders = sanitizeCustomHeaders(message.headers)
  const threadingHeaders = buildThreadingHeaders(message.threading)
  const headers = customHeaders || threadingHeaders ? { ...customHeaders, ...threadingHeaders } : undefined

  return {
    from: RESEND_FROM,
    to: [message.to],
    subject: message.subject,
    html: message.html,
    // An empty string stops Resend generating a plain-text part, matching the HTML-only emails sent today.
    text: message.text ?? "",
    replyTo: validateReplyTo(message.replyTo),
    headers,
  }
}

function isRetryable(error: { statusCode: number | null; name: string }) {
  if (RETRYABLE_ERROR_NAMES.has(error.name)) return true
  // statusCode null covers network failures and timeouts; the idempotency key makes resending safe.
  if (error.statusCode === null) return true
  return error.statusCode >= 500
}

function retryDelayMs(attempt: number, headers: Record<string, string> | null) {
  const retryAfter = Number.parseInt(headers?.["retry-after"] ?? "", 10)
  if (Number.isFinite(retryAfter) && retryAfter >= 0) return retryAfter * 1000
  return DEFAULT_RETRY_DELAY_MS * attempt
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Sends one email through Resend. Resolves only once Resend has accepted the message; every
 * failure throws. Retries reuse the same idempotency key, so a timed-out request that Resend did
 * accept is never delivered twice.
 */
export async function sendViaResend(message: ResendMailMessage): Promise<{ id: string }> {
  const payload = buildResendPayload(message)
  const idempotencyKey = resolveIdempotencyKey(message.idempotencyKey)
  const client = getResendClient()

  for (let attempt = 1; attempt <= MAX_SEND_ATTEMPTS; attempt++) {
    const { data, error, headers } = await client.emails.send(payload, {
      idempotencyKey,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    if (!error) {
      if (data?.id) return { id: data.id }
      // Accepted (2xx) without an id: the email may have gone out, so never resend.
      throw new ResendMailError({ stage: "send", code: "unexpected_response", attempts: attempt })
    }

    const retryable = isRetryable(error)
    const failure = new ResendMailError({
      stage: "send",
      status: error.statusCode ?? undefined,
      code: error.name,
      attempts: attempt,
      retryable,
    })

    if (!retryable || attempt === MAX_SEND_ATTEMPTS) throw failure

    const delay = retryDelayMs(attempt, headers)
    if (delay > MAX_RETRY_DELAY_MS) throw failure
    await sleep(delay)
  }

  throw new ResendMailError({ stage: "send", code: "exhausted", attempts: MAX_SEND_ATTEMPTS })
}
