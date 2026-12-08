import { randomUUID } from "node:crypto"

export type DbFailureKind =
  | "missing_table"
  | "missing_column"
  | "missing_relationship"
  | "missing_function"
  | "insufficient_permissions"
  | "missing_settings"
  | "connection_failure"
  | "unexpected"

export type DbErrorLike = { code?: unknown; message?: unknown; name?: unknown } | null | undefined

/** Safe to return to an authenticated administrator: identifiers and codes only, never row data or credentials. */
export type DbDiagnostic = {
  reference: string
  kind: DbFailureKind
  db_code: string | null
  db_message: string | null
  table: string
  route: string
  /** HTTP status of the PostgREST response; the only signal when a count-only (HEAD) request fails without a body. */
  http_status: number | null
  project_ref: string
  environment: string
  occurred_at: string
}

// Postgres SQLSTATE and PostgREST error codes. Classification is by code only: message text such as
// "does not exist" or "schema cache" appears in several different failures and must not decide the kind.
const CODE_KIND: Record<string, DbFailureKind> = {
  "42P01": "missing_table",
  "3F000": "missing_table",
  PGRST205: "missing_table",
  "42703": "missing_column",
  PGRST204: "missing_column",
  PGRST200: "missing_relationship",
  PGRST201: "missing_relationship",
  "42883": "missing_function",
  PGRST202: "missing_function",
  PGRST203: "missing_function",
  "42501": "insufficient_permissions",
  "28000": "insufficient_permissions",
  "28P01": "insufficient_permissions",
  PGRST301: "insufficient_permissions",
  PGRST302: "insufficient_permissions",
  PGRST000: "connection_failure",
  PGRST001: "connection_failure",
  PGRST002: "connection_failure",
  PGRST003: "connection_failure",
  "53300": "connection_failure",
  "57P01": "connection_failure",
  "57P03": "connection_failure",
}

const NETWORK_MESSAGE = /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN|socket hang up|network error/i
const CREDENTIAL_MESSAGE = /invalid api key|no api key|invalid jwt|jwt expired/i

export const KIND_MESSAGE: Record<DbFailureKind, string> = {
  missing_table: "The database reported that a national automation table does not exist.",
  missing_column: "The database is missing a column this page needs.",
  missing_relationship: "The database API could not find a relationship between two tables.",
  missing_function: "The database is missing a function this action needs.",
  insufficient_permissions: "The database refused the server's credentials or permissions.",
  missing_settings: "The automation settings record is missing.",
  connection_failure: "The database could not be reached.",
  unexpected: "An unexpected database error occurred.",
}

function codeOf(error: DbErrorLike): string | null {
  const code = error?.code
  return typeof code === "string" && code.trim() ? code.trim() : null
}

export function classifyDbError(error: DbErrorLike): DbFailureKind {
  if (!error) return "unexpected"
  const code = codeOf(error)
  if (code) {
    if (CODE_KIND[code]) return CODE_KIND[code]
    if (code.startsWith("08")) return "connection_failure"
    return "unexpected"
  }
  const message = typeof error.message === "string" ? error.message : ""
  if (error.name === "AbortError" || NETWORK_MESSAGE.test(message)) return "connection_failure"
  if (CREDENTIAL_MESSAGE.test(message)) return "insufficient_permissions"
  return "unexpected"
}

export function sanitiseDbMessage(message: unknown): string | null {
  if (typeof message !== "string" || !message.trim()) return null
  let text = message.split(/\r?\n/)[0]
  text = text
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[redacted-token]")
    .replace(/\b(?:sb|sk|pk|rk)_[\w-]{8,}/gi, "[redacted-key]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[redacted-email]")
    .replace(/=\([^)]*\)/g, "=([redacted])")
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, "[redacted]")
  if (/invalid input|violates|duplicate key/i.test(text)) text = text.replace(/"[^"]*"/g, '"[redacted]"')
  return text.length > 240 ? `${text.slice(0, 237)}...` : text
}

export function supabaseProjectRef(url: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL): string {
  if (!url) return "unset"
  try {
    const host = new URL(url).hostname.toLowerCase()
    const match = /^([a-z0-9]{20})\.supabase\.(?:co|in|net)$/.exec(host)
    if (match) return match[1]
    return `custom-host:${host}`
  } catch {
    return "invalid-url"
  }
}

export function deploymentEnvironment(): string {
  return process.env.VERCEL_ENV || process.env.NODE_ENV || "unknown"
}

export function buildDbDiagnostic(input: {
  error: DbErrorLike
  kind?: DbFailureKind
  table: string
  route: string
  httpStatus?: number | null
  now?: Date
}): DbDiagnostic {
  const status = typeof input.httpStatus === "number" && input.httpStatus > 0 ? input.httpStatus : null
  const detail = input.error as { details?: unknown; hint?: unknown } | null | undefined
  const message =
    sanitiseDbMessage(input.error?.message) ??
    sanitiseDbMessage(detail?.details) ??
    sanitiseDbMessage(detail?.hint) ??
    (status ? `HTTP ${status} returned without an error body` : null)
  return {
    reference: `NA-${randomUUID().slice(0, 8).toUpperCase()}`,
    kind: input.kind ?? classifyDbError(input.error),
    db_code: codeOf(input.error),
    db_message: message,
    table:   input.table,
    route: input.route,
    http_status: input.httpStatus ?? null,
    project_ref: supabaseProjectRef(),
    environment: deploymentEnvironment(),
    occurred_at: (input.now ?? new Date()).toISOString(),
  }
}

export function dbFailureStatus(kind: DbFailureKind): number {
  return kind === "unexpected" || kind === "insufficient_permissions" ? 500 : 503
}

export function logDbDiagnostic(diagnostic: DbDiagnostic) {
  console.error("[national-automation] db_failure", JSON.stringify(diagnostic))
}
