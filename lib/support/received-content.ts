import PostalMime, { decodeWords, type Address } from "postal-mime"
import type { Resend } from "resend"
import {
  htmlToPlainText,
  lowercaseHeaders,
  normalizeMessageId,
  parseAddress,
  parseMessageIds,
} from "@/lib/support/email"
import { SupportError } from "@/lib/support/errors"
import {
  classifySender,
  normalizeAuthResult,
  type AuthenticationResults,
  type SenderVerification,
} from "@/lib/support/verification"

export type ResendClient = Pick<Resend, "webhooks" | "emails">
export type ReceivedEmail = NonNullable<Awaited<ReturnType<ResendClient["emails"]["receiving"]["get"]>>["data"]>
export type RawEmailFetcher = (url: string, signal: AbortSignal) => Promise<ArrayBuffer | null>

export const NO_SUBJECT = "(no subject)"
export const MAX_SUBJECT_CHARS = 500
const MAX_TEXT_CHARS = 100_000
const MAX_HTML_CHARS = 500_000
const MAX_RAW_BYTES = 25 * 1024 * 1024
const RESEND_FETCH_TIMEOUT_MS = 10_000
const RAW_FETCH_TIMEOUT_MS = 15_000

export interface ReceivedContent {
  sender: { address: string; name: string | null } | null
  subject: string
  text: string
  html: string | null
  headers: Record<string, string>
  authentication: AuthenticationResults
  verification: SenderVerification
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  usedRawFallback: boolean
}

/** Fetches the full received email over the authenticated Receiving API (the webhook carries metadata only). */
export async function fetchReceivedEmail(resend: ResendClient, emailId: string): Promise<ReceivedEmail> {
  const { data, error } = await resend.emails.receiving.get(
    emailId,
    { html_format: "cid" },
    { signal: AbortSignal.timeout(RESEND_FETCH_TIMEOUT_MS) },
  )
  if (error || !data) throw new SupportError(502, "resend_fetch_failed")
  return data
}

/** Downloads the original message from Resend's short-lived signed URL. */
export const fetchRawEmail: RawEmailFetcher = async (url, signal) => {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return null
  }
  if (target.protocol !== "https:") return null

  const response = await fetch(target, { signal, redirect: "error" })
  if (!response.ok) return null
  if (Number(response.headers.get("content-length") ?? 0) > MAX_RAW_BYTES) return null
  const buffer = await response.arrayBuffer()
  return buffer.byteLength > MAX_RAW_BYTES ? null : buffer
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function decodeHeader(value: string | undefined): string {
  if (!value) return ""
  try {
    return decodeWords(value).replace(/\s+/g, " ").trim()
  } catch {
    return value.trim()
  }
}

function mailboxOf(address: Address | undefined): { address: string; name: string | null } | null {
  if (!address) return null
  if ("address" in address && address.address) {
    return parseAddress(address.name ? `${address.name} <${address.address}>` : address.address)
  }
  if ("group" in address && address.group?.[0]) return mailboxOf(address.group[0])
  return null
}

async function parseRawEmail(url: string, fetchRaw: RawEmailFetcher) {
  try {
    const raw = await fetchRaw(url, AbortSignal.timeout(RAW_FETCH_TIMEOUT_MS))
    if (!raw) return null
    return await PostalMime.parse(raw, { attachmentEncoding: "arraybuffer" })
  } catch (error) {
    console.warn("[support] Could not parse the raw email:", error instanceof Error ? error.name : "unknown")
    return null
  }
}

/**
 * Builds the stored content for a received email. Resend's parsed fields come first; when the
 * subject, body or sender are missing, the decoded headers and then the original MIME message
 * (from `raw.download_url`) fill the gaps.
 */
export async function resolveReceivedContent(
  email: ReceivedEmail,
  options: { fetchRaw?: RawEmailFetcher } = {},
): Promise<ReceivedContent> {
  const headers = lowercaseHeaders(email.headers)
  let sender = parseAddress(email.from) ?? parseAddress(decodeHeader(headers["from"]))
  let subject = stringValue(email.subject).trim() || decodeHeader(headers["subject"])
  let text = stringValue(email.text)
  let html: string | null = stringValue(email.html).trim() ? stringValue(email.html) : null
  let messageId = normalizeMessageId(email.message_id || headers["message-id"])
  let inReplyTo = parseMessageIds(headers["in-reply-to"])[0] ?? null
  let references = parseMessageIds(headers["references"])
  let usedRawFallback = false

  const rawUrl = (email as { raw?: { download_url?: string } | null }).raw?.download_url
  const bodyMissing = !text.trim() && !html
  if ((bodyMissing || !subject || !sender) && rawUrl) {
    const parsed = await parseRawEmail(rawUrl, options.fetchRaw ?? fetchRawEmail)
    if (parsed) {
      usedRawFallback = true
      if (!subject && parsed.subject) subject = parsed.subject.replace(/\s+/g, " ").trim()
      if (!text.trim() && parsed.text?.trim()) text = parsed.text
      if (!html && parsed.html?.trim()) html = parsed.html
      const rawSender = mailboxOf(parsed.from)
      if (!sender) sender = rawSender
      else if (!sender.name && rawSender?.address === sender.address && rawSender.name) sender = rawSender
      messageId ??= normalizeMessageId(parsed.messageId)
      inReplyTo ??= parseMessageIds(parsed.inReplyTo)[0] ?? null
      if (references.length === 0) references = parseMessageIds(parsed.references)
    }
  }

  html = html ? html.slice(0, MAX_HTML_CHARS) : null
  text = text.slice(0, MAX_TEXT_CHARS)
  if (!text.trim() && html) text = htmlToPlainText(html).slice(0, MAX_TEXT_CHARS)

  const reported = (email as { authentication?: Record<string, unknown> | null }).authentication
  const authentication: AuthenticationResults = {
    spf: normalizeAuthResult(reported?.spf),
    dkim: normalizeAuthResult(reported?.dkim),
    dmarc: normalizeAuthResult(reported?.dmarc),
  }

  return {
    sender,
    subject: subject.slice(0, MAX_SUBJECT_CHARS),
    text,
    html,
    headers,
    authentication,
    verification: classifySender(authentication),
    messageId,
    inReplyTo,
    references,
    usedRawFallback,
  }
}

/** True when nothing at all could be read from the email, which means Resend has not parsed it yet. */
export function isContentEmpty(content: ReceivedContent, attachmentCount: number): boolean {
  return !content.subject && !content.text.trim() && !content.html && attachmentCount === 0
}
