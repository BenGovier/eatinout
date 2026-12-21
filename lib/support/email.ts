import { randomInt } from "node:crypto"

const REFERENCE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const REFERENCE_TAG_PATTERN = /\[Ref:\s*(EO-[A-Z2-9]{6})\]/i
const MESSAGE_ID_PATTERN = /<[^<>\s@]+@[^<>\s@]+>/g
const SINGLE_MESSAGE_ID_PATTERN = /^<[^<>\s@]{1,250}@[^<>\s@]{1,250}>$/
const MAX_THREAD_IDS = 20

const RISKY_EXTENSIONS = new Set([
  "exe", "msi", "bat", "cmd", "com", "scr", "pif", "cpl", "js", "jse", "vbs", "vbe", "wsf", "ps1",
  "jar", "lnk", "hta", "html", "htm", "svg", "xhtml", "iso", "img", "docm", "xlsm", "pptm", "reg",
])

export function generateReferenceCode(): string {
  let code = "EO-"
  for (let i = 0; i < 6; i++) code += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)]
  return code
}

export function extractReferenceCode(subject: string): string | null {
  return subject.match(REFERENCE_TAG_PATTERN)?.[1]?.toUpperCase() ?? null
}

export function normalizeEmail(address: string): string {
  return address.trim().toLowerCase()
}

/** Parses `Name <a@b.c>` or `a@b.c`. Returns null for anything that is not a single plain address. */
export function parseAddress(value: string | null | undefined): { address: string; name: string | null } | null {
  if (!value) return null
  const trimmed = value.trim()
  const angle = trimmed.match(/^(.*)<([^<>\s]+@[^<>\s]+)>\s*$/)
  const raw = angle ? angle[2] : trimmed
  if (!/^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/.test(raw)) return null
  const name = angle ? angle[1].trim().replace(/^"|"$/g, "").trim() : ""
  return { address: normalizeEmail(raw), name: name ? name.slice(0, 200) : null }
}

export function addressList(values: Array<string | null | undefined> | null | undefined): string[] {
  return (values ?? []).flatMap((value) => {
    const parsed = parseAddress(value)
    return parsed ? [parsed.address] : []
  })
}

export function lowercaseHeaders(headers: Record<string, unknown> | null | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (typeof value === "string") result[name.toLowerCase()] = value
    else if (Array.isArray(value)) result[name.toLowerCase()] = value.filter((v) => typeof v === "string").join(" ")
  }
  return result
}

export function parseMessageIds(value: string | null | undefined): string[] {
  if (!value) return []
  return Array.from(new Set(value.match(MESSAGE_ID_PATTERN) ?? [])).slice(-MAX_THREAD_IDS)
}

export function normalizeMessageId(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  const wrapped = trimmed.startsWith("<") ? trimmed : `<${trimmed}>`
  return SINGLE_MESSAGE_ID_PATTERN.test(wrapped) ? wrapped : null
}

/** RFC 3834 and common vendor markers for out-of-office replies, bounces and bulk mail. */
export function isAutomatedMessage(headers: Record<string, string>, fromAddress: string, subject: string): boolean {
  const autoSubmitted = headers["auto-submitted"]?.trim().toLowerCase()
  if (autoSubmitted && autoSubmitted !== "no") return true
  if (headers["x-autoreply"] || headers["x-autorespond"] || headers["x-auto-reply"]) return true
  const precedence = headers["precedence"]?.trim().toLowerCase()
  if (precedence && ["bulk", "junk", "list", "auto_reply"].includes(precedence)) return true
  if (/^(mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i.test(fromAddress)) return true
  return /^(automatic reply|auto(-|\s)?reply|out of (the )?office|undeliverable|delivery status notification)\b/i.test(
    subject.trim(),
  )
}

export function isRiskyAttachment(filename: string | null | undefined, contentType: string | null | undefined): boolean {
  const extension = filename?.split(".").pop()?.toLowerCase() ?? ""
  if (RISKY_EXTENSIONS.has(extension)) return true
  const type = contentType?.toLowerCase() ?? ""
  return /(javascript|x-msdownload|x-msdos|html|svg|x-sh|x-bat)/.test(type)
}

export function sanitizeFilename(filename: string | null | undefined): string {
  const cleaned = (filename ?? "")
    .replace(/[\r\n"\\/]/g, "_")
    .replace(/[^\x20-\x7E]/g, "_")
    .trim()
    .slice(0, 150)
  return cleaned || "attachment"
}

export function htmlToPlainText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|table)>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim()
}

export function previewText(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 200)
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export function buildReplySubject(originalSubject: string, referenceCode: string): string {
  const withoutTag = originalSubject.replace(REFERENCE_TAG_PATTERN, "").replace(/\s{2,}/g, " ").trim()
  const base = withoutTag.replace(/^((re|aw|sv|fwd?|fw)\s*:\s*)+/i, "").trim() || "Your message to EatinOut"
  return `Re: ${base} [Ref: ${referenceCode}]`.slice(0, 250)
}

/** Message-IDs for In-Reply-To and References, so the customer's mail client keeps one thread. */
export function buildThreadHeaders(parent: { message_id: string | null; references_ids: string[] } | null) {
  if (!parent?.message_id) return undefined
  const references = Array.from(new Set([...parent.references_ids, parent.message_id])).slice(-MAX_THREAD_IDS)
  return { inReplyTo: parent.message_id, references }
}

export function buildReplyBodies(input: {
  body: string
  quote?: { from: string; sentAt: string; text: string } | null
}) {
  const quoteText = input.quote ? input.quote.text.trim().slice(0, 3000) : ""
  const quoteHeader = input.quote ? `On ${input.quote.sentAt}, ${input.quote.from} wrote:` : ""

  const text = [
    input.body,
    "",
    "EatinOut Support",
    ...(input.quote ? ["", quoteHeader, ...quoteText.split("\n").map((line) => `> ${line}`)] : []),
  ].join("\n")

  const paragraphs = escapeHtml(input.body).replace(/\r?\n/g, "<br>")
  const quoteHtml = input.quote
    ? `<p style="margin:24px 0 8px;color:#6b7280;font-size:13px">${escapeHtml(quoteHeader)}</p>` +
      `<blockquote style="margin:0;padding-left:12px;border-left:2px solid #d1d5db;color:#6b7280;font-size:13px">` +
      `${escapeHtml(quoteText).replace(/\r?\n/g, "<br>")}</blockquote>`
    : ""

  const html =
    `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#111827">` +
    `<div>${paragraphs}</div>` +
    `<p style="margin-top:24px">EatinOut Support</p>` +
    quoteHtml +
    `</body></html>`

  return { text, html }
}
