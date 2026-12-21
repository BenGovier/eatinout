import { MailConfigurationError } from "@/lib/mail/transport"

const GRAPH_SEND_BASE_URL = "https://graph.microsoft.com/v1.0/users"
const GRAPH_SCOPE = "https://graph.microsoft.com/.default"
const TOKEN_REFRESH_MARGIN_MS = 60_000
const REQUEST_TIMEOUT_MS = 10_000
const MAX_SEND_ATTEMPTS = 3
const MAX_RETRY_DELAY_MS = 5_000
const DEFAULT_RETRY_DELAY_MS = 500

export interface GraphConfig {
  tenantId: string
  clientId: string
  clientSecret: string
}

export interface GraphMailMessage {
  sender: { name: string; address: string }
  to: string
  subject: string
  html: string
  replyTo?: { name: string; address: string }
  headers?: Record<string, string>
  saveToSentItems?: boolean
}

type GraphStage = "token" | "send"

/** Carries only diagnostic fields that are safe to log: no tokens, secrets, addresses or message content. */
export class GraphMailError extends Error {
  readonly stage: GraphStage
  readonly status?: number
  readonly code?: string
  readonly aadsts?: number
  readonly requestId?: string
  readonly retryable: boolean

  constructor(details: {
    stage: GraphStage
    status?: number
    code?: string
    aadsts?: number
    requestId?: string
    retryable?: boolean
  }) {
    super(`Microsoft Graph ${details.stage} request failed`)
    this.name = "GraphMailError"
    this.stage = details.stage
    this.status = details.status
    this.code = details.code
    this.aadsts = details.aadsts
    this.requestId = details.requestId
    this.retryable = details.retryable ?? false
  }
}

export function getGraphConfig(): GraphConfig {
  const tenantId = process.env.MS_GRAPH_TENANT_ID?.trim()
  const clientId = process.env.MS_GRAPH_CLIENT_ID?.trim()
  const clientSecret = process.env.MS_GRAPH_CLIENT_SECRET?.trim()

  if (!tenantId || !clientId || !clientSecret) {
    const missing = [
      !tenantId && "MS_GRAPH_TENANT_ID",
      !clientId && "MS_GRAPH_CLIENT_ID",
      !clientSecret && "MS_GRAPH_CLIENT_SECRET",
    ]
      .filter(Boolean)
      .join(", ")
    console.error(`[mail] Refusing to send email via Microsoft Graph: missing environment variable(s) ${missing}`)
    throw new MailConfigurationError()
  }

  return { tenantId, clientId, clientSecret }
}

interface CachedToken {
  key: string
  value: string
  expiresAt: number
}

let cachedToken: CachedToken | null = null
let pendingToken: { key: string; promise: Promise<string> } | null = null

export function clearGraphTokenCache() {
  cachedToken = null
  pendingToken = null
}

function tokenCacheKey(config: GraphConfig) {
  return `${config.tenantId}:${config.clientId}`
}

function readRequestId(response: Response) {
  return response.headers.get("request-id") ?? response.headers.get("client-request-id") ?? undefined
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>
  } catch {
    return {}
  }
}

async function requestToken(config: GraphConfig): Promise<{ value: string; expiresInSeconds: number }> {
  const url = `https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    scope: GRAPH_SCOPE,
    grant_type: "client_credentials",
  })

  let response: Response
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    throw new GraphMailError({ stage: "token", code: "network_error", retryable: true })
  }

  const payload = await readJson(response)

  if (!response.ok) {
    const errorCodes = Array.isArray(payload.error_codes) ? payload.error_codes : []
    throw new GraphMailError({
      stage: "token",
      status: response.status,
      code: typeof payload.error === "string" ? payload.error : undefined,
      aadsts: typeof errorCodes[0] === "number" ? errorCodes[0] : undefined,
      requestId: readRequestId(response),
      retryable: response.status >= 500,
    })
  }

  const value = payload.access_token
  const expiresInSeconds = Number(payload.expires_in)
  if (typeof value !== "string" || !value || !Number.isFinite(expiresInSeconds)) {
    throw new GraphMailError({ stage: "token", status: response.status, code: "invalid_token_response" })
  }

  return { value, expiresInSeconds }
}

async function fetchTokenWithRetry(config: GraphConfig): Promise<string> {
  try {
    const token = await requestToken(config)
    cachedToken = {
      key: tokenCacheKey(config),
      value: token.value,
      expiresAt: Date.now() + token.expiresInSeconds * 1000,
    }
    return token.value
  } catch (error) {
    // No email has been submitted at this stage, so one retry cannot cause a duplicate send.
    if (error instanceof GraphMailError && error.retryable) {
      const token = await requestToken(config)
      cachedToken = {
        key: tokenCacheKey(config),
        value: token.value,
        expiresAt: Date.now() + token.expiresInSeconds * 1000,
      }
      return token.value
    }
    throw error
  }
}

async function getAccessToken(config: GraphConfig, forceRefresh = false): Promise<string> {
  const key = tokenCacheKey(config)

  if (!forceRefresh && cachedToken?.key === key && cachedToken.expiresAt - TOKEN_REFRESH_MARGIN_MS > Date.now()) {
    return cachedToken.value
  }

  if (!forceRefresh && pendingToken?.key === key) {
    return pendingToken.promise
  }

  const promise = fetchTokenWithRetry(config).finally(() => {
    if (pendingToken?.promise === promise) pendingToken = null
  })
  pendingToken = { key, promise }
  return promise
}

function toRecipients(addresses: string) {
  return addresses
    .split(",")
    .map((address) => address.trim())
    .filter(Boolean)
    .map((address) => ({ emailAddress: { address } }))
}

function toInternetMessageHeaders(headers: Record<string, string> | undefined) {
  if (!headers) return undefined

  const custom = Object.entries(headers).filter(([name]) => {
    // Graph only accepts custom "X-" headers; anything else would make the whole request fail.
    const allowed = /^x-/i.test(name)
    if (!allowed) console.warn(`[mail] Dropping header not supported by Microsoft Graph: ${name}`)
    return allowed
  })

  return custom.length ? custom.map(([name, value]) => ({ name, value })) : undefined
}

export function buildGraphSendMailPayload(message: GraphMailMessage) {
  const internetMessageHeaders = toInternetMessageHeaders(message.headers)

  return {
    message: {
      subject: message.subject,
      body: { contentType: "HTML", content: message.html },
      from: { emailAddress: { name: message.sender.name, address: message.sender.address } },
      toRecipients: toRecipients(message.to),
      ...(message.replyTo && {
        replyTo: [{ emailAddress: { name: message.replyTo.name, address: message.replyTo.address } }],
      }),
      ...(internetMessageHeaders && { internetMessageHeaders }),
    },
    // Opt-in only (strictly `true`), so one-time codes and password-reset links stay out of the shared mailbox.
    saveToSentItems: message.saveToSentItems === true,
  }
}

function retryDelayMs(response: Response, attempt: number) {
  const retryAfter = response.headers.get("retry-after")
  if (retryAfter !== null) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
  }
  return DEFAULT_RETRY_DELAY_MS * attempt
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Sends one message through Microsoft Graph. Graph's sendMail has no idempotency key, so a request is
 * only retried when Graph has explicitly refused it without processing it (401 with a stale token,
 * 429 throttling, 503 unavailable). Timeouts, network errors and every other failure are not retried,
 * because the message may already have been accepted.
 */
export async function sendViaGraph(message: GraphMailMessage): Promise<void> {
  const config = getGraphConfig()
  const url = `${GRAPH_SEND_BASE_URL}/${encodeURIComponent(message.sender.address)}/sendMail`
  const body = JSON.stringify(buildGraphSendMailPayload(message))

  let forceTokenRefresh = false
  let refreshedAfterUnauthorized = false

  for (let attempt = 1; attempt <= MAX_SEND_ATTEMPTS; attempt++) {
    const token = await getAccessToken(config, forceTokenRefresh)
    forceTokenRefresh = false

    let response: Response
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      throw new GraphMailError({ stage: "send", code: "network_error_not_retried" })
    }

    if (response.status === 202) return

    const payload = await readJson(response)
    const graphError = payload.error as { code?: unknown } | undefined
    const failure = new GraphMailError({
      stage: "send",
      status: response.status,
      code: typeof graphError?.code === "string" ? graphError.code : undefined,
      requestId: readRequestId(response),
    })

    const isLastAttempt = attempt === MAX_SEND_ATTEMPTS

    if (response.status === 401 && !refreshedAfterUnauthorized && !isLastAttempt) {
      refreshedAfterUnauthorized = true
      forceTokenRefresh = true
      continue
    }

    if ((response.status === 429 || response.status === 503) && !isLastAttempt) {
      const delay = retryDelayMs(response, attempt)
      if (delay > MAX_RETRY_DELAY_MS) throw failure
      await sleep(delay)
      continue
    }

    throw failure
  }

  throw new GraphMailError({ stage: "send", code: "retries_exhausted" })
}
