import type { Resend } from "resend"
import type { SupportConfig } from "@/lib/support/config"
import {
  addressList,
  extractReferenceCode,
  generateReferenceCode,
  htmlToPlainText,
  isAutomatedMessage,
  isRiskyAttachment,
  lowercaseHeaders,
  normalizeMessageId,
  parseAddress,
  parseMessageIds,
  previewText,
} from "@/lib/support/email"
import { SupportError, SupportNotReadyError } from "@/lib/support/errors"
import { applyDeliveryEvent, DELIVERY_EVENT_TYPES } from "@/lib/support/replies"
import type { SupportStore } from "@/lib/support/store"
import type { ConversationRow } from "@/lib/support/types"

export const MAX_WEBHOOK_BODY_BYTES = 1_000_000
const MAX_TEXT_CHARS = 100_000
const MAX_HTML_CHARS = 500_000
const MAX_ATTACHMENTS = 50
const RESEND_FETCH_TIMEOUT_MS = 10_000
const SVIX_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/

export type ResendClient = Pick<Resend, "webhooks" | "emails">

export interface WebhookDeps {
  store: SupportStore
  config: SupportConfig
  resend: ResendClient
  now?: () => Date
}

export interface WebhookResult {
  status: number
  body: Record<string, unknown>
}

type Outcome = { status: "processed" | "ignored"; note?: string }

interface ReceivedEventData {
  email_id: string
  created_at?: string
  to?: string[]
  cc?: string[]
  bcc?: string[]
  received_for?: string[]
}

interface ReceivedAuthentication {
  spf?: string
  dkim?: string
  dmarc?: string
}

/**
 * Handles one Resend webhook delivery. Responds 2xx only once the event is safely stored or
 * deliberately ignored, so Resend retries anything that failed part-way.
 */
export async function handleResendWebhook(
  input: { rawBody: string; headers: Headers },
  deps: WebhookDeps,
): Promise<WebhookResult> {
  const svixId = input.headers.get("svix-id")
  const timestamp = input.headers.get("svix-timestamp")
  const signature = input.headers.get("svix-signature")
  if (!svixId || !timestamp || !signature) return { status: 400, body: { error: "missing_signature" } }

  let event: { type: string; data: unknown }
  try {
    event = deps.resend.webhooks.verify({
      payload: input.rawBody,
      headers: { id: svixId, timestamp, signature },
      webhookSecret: deps.config.webhookSecret,
    }) as { type: string; data: unknown }
  } catch {
    console.warn("[support] Rejected webhook with an invalid signature")
    return { status: 401, body: { error: "invalid_signature" } }
  }
  if (!SVIX_ID_PATTERN.test(svixId)) return { status: 400, body: { error: "invalid_event_id" } }

  try {
    const claim = await deps.store.claimWebhookEvent(svixId, event.type)
    if (claim === "duplicate") return { status: 200, body: { ok: true, duplicate: true } }
    if (claim === "in_progress") return { status: 409, body: { error: "in_progress" } }
  } catch (error) {
    return failure(error)
  }

  try {
    const outcome = await dispatch(event, deps)
    await deps.store.completeWebhookEvent(svixId, outcome.status, outcome.note)
    return { status: 200, body: { ok: true, result: outcome.status } }
  } catch (error) {
    const code = error instanceof SupportError ? error.code : "processing_error"
    await deps.store.completeWebhookEvent(svixId, "failed", code).catch(() => undefined)
    return failure(error)
  }
}

function failure(error: unknown): WebhookResult {
  if (error instanceof SupportNotReadyError) return { status: 503, body: { error: error.code } }
  if (error instanceof SupportError) return { status: error.status >= 500 ? error.status : 500, body: { error: error.code } }
  console.error("[support] Webhook processing failed:", error instanceof Error ? error.name : "unknown")
  return { status: 500, body: { error: "processing_error" } }
}

async function dispatch(event: { type: string; data: unknown }, deps: WebhookDeps): Promise<Outcome> {
  if (event.type === "email.received") return ingestReceivedEmail(event.data as ReceivedEventData, deps)
  if (DELIVERY_EVENT_TYPES.has(event.type)) {
    return applyDeliveryEvent(event.type, event.data as { email_id: string; message_id?: string }, deps.store)
  }
  return { status: "ignored", note: "unhandled_event_type" }
}

async function ingestReceivedEmail(data: ReceivedEventData, deps: WebhookDeps): Promise<Outcome> {
  const { store, config } = deps
  if (!data?.email_id || typeof data.email_id !== "string") return { status: "ignored", note: "missing_email_id" }

  const recipients = [
    ...addressList(data.to),
    ...addressList(data.cc),
    ...addressList(data.bcc),
    ...addressList(data.received_for),
  ]
  if (!recipients.some((address) => config.acceptedRecipients.includes(address))) {
    return { status: "ignored", note: "recipient_not_accepted" }
  }

  if (await store.findMessageByResendEmailId(data.email_id)) return { status: "processed", note: "duplicate_email" }

  // The webhook carries metadata only; the body is fetched over the authenticated API.
  const { data: email, error } = await deps.resend.emails.receiving.get(
    data.email_id,
    { html_format: "cid" },
    { signal: AbortSignal.timeout(RESEND_FETCH_TIMEOUT_MS) },
  )
  if (error || !email) throw new SupportError(502, "resend_fetch_failed")

  const headers = lowercaseHeaders(email.headers)
  const sender = parseAddress(email.from) ?? parseAddress(headers["from"])
  if (!sender) return { status: "ignored", note: "invalid_sender" }

  // Mail from our own addresses is either a forwarding loop or a "Forward" rule that rewrote the
  // sender to info@ (use "Redirect" instead). Either way it must not become a customer conversation.
  if (config.ownAddresses.includes(sender.address)) return { status: "ignored", note: "own_address" }
  if (headers["x-eatinout-support"]) return { status: "ignored", note: "own_reply_loop" }

  const subject = (email.subject ?? "").slice(0, 500)
  const authentication = ((email as { authentication?: ReceivedAuthentication | null }).authentication ?? null) as
    | ReceivedAuthentication
    | null
  // Computed by Resend's receiving server, so the sender cannot forge it. A DKIM pass is aligned with
  // the From domain; DMARC pass covers aligned SPF too.
  const senderVerified = authentication?.dkim === "pass" || authentication?.dmarc === "pass"
  const automated = isAutomatedMessage(headers, sender.address, subject)

  const messageId = normalizeMessageId(email.message_id || headers["message-id"])
  const inReplyTo = parseMessageIds(headers["in-reply-to"])[0] ?? null
  const references = parseMessageIds(headers["references"])

  const html = email.html ? email.html.slice(0, MAX_HTML_CHARS) : null
  let text = (email.text ?? "").slice(0, MAX_TEXT_CHARS)
  if (!text.trim() && html) text = htmlToPlainText(html).slice(0, MAX_TEXT_CHARS)

  const receivedAt = validIso(email.created_at) ?? validIso(data.created_at) ?? (deps.now?.() ?? new Date()).toISOString()

  let conversation = await findThread({ store, senderAddress: sender.address, messageId, inReplyTo, references, subject })

  if (!conversation) {
    const linkedUser = senderVerified && !automated ? await store.findUserByEmail(sender.address) : null
    const result = await store.createConversation({
      reference_code: generateReferenceCode(),
      subject: subject || "(no subject)",
      customer_email: sender.address,
      customer_name: sender.name,
      customer_user_id: linkedUser?.id ?? null,
      sender_verified: senderVerified,
      origin_resend_email_id: data.email_id,
      last_message_at: receivedAt,
      last_message_preview: "",
    })
    conversation = result.conversation
  } else if (senderVerified && !automated && !conversation.customer_user_id) {
    const linkedUser = await store.findUserByEmail(sender.address)
    if (linkedUser) {
      conversation = await store.updateConversation(conversation.id, {
        customer_user_id: linkedUser.id,
        sender_verified: true,
      })
    }
  }

  const { message, created } = await store.insertMessage({
    conversation_id: conversation.id,
    direction: "inbound",
    resend_email_id: data.email_id,
    message_id: messageId,
    in_reply_to: inReplyTo,
    references_ids: references,
    from_email: sender.address,
    from_name: sender.name,
    to_emails: addressList(email.to),
    cc_emails: addressList(email.cc),
    subject,
    text_body: text,
    html_body: html,
    sent_by_admin_id: null,
    client_request_id: null,
    delivery_status: "received",
    delivery_error_code: null,
    auth_spf: authentication?.spf ?? null,
    auth_dkim: authentication?.dkim ?? null,
    auth_dmarc: authentication?.dmarc ?? null,
    sender_verified: senderVerified,
    is_auto_reply: automated,
    created_at: receivedAt,
  })
  if (!created) return { status: "processed", note: "duplicate_email" }

  const attachments = (email.attachments ?? []).slice(0, MAX_ATTACHMENTS)
  await store.insertAttachments(
    attachments.map((attachment) => ({
      message_id: message.id,
      conversation_id: conversation.id,
      resend_email_id: data.email_id,
      resend_attachment_id: attachment.id,
      filename: attachment.filename?.slice(0, 255) ?? null,
      content_type: attachment.content_type?.slice(0, 255) ?? null,
      size_bytes: typeof attachment.size === "number" ? attachment.size : null,
      content_disposition: attachment.content_disposition ?? null,
      content_id: attachment.content_id ?? null,
      is_risky: isRiskyAttachment(attachment.filename, attachment.content_type),
    })),
  )

  await store.recordInbound(conversation.id, previewText(text || subject), receivedAt, !automated)
  return { status: "processed" }
}

/**
 * A reply joins an existing conversation only when it references one of that conversation's
 * Message-IDs (or its [Ref: EO-XXXXXX] tag) AND comes from that conversation's customer.
 * Anything else starts a new conversation, so a spoofed or guessed reference cannot inject
 * messages into another customer's thread.
 */
async function findThread(input: {
  store: SupportStore
  senderAddress: string
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  subject: string
}): Promise<ConversationRow | null> {
  const candidateIds = Array.from(new Set([input.inReplyTo, ...input.references]))
    .filter((id): id is string => Boolean(id) && id !== input.messageId)
    .slice(-20)

  if (candidateIds.length > 0) {
    const matches = await input.store.findConversationsByMessageIds(candidateIds)
    const match = matches
      .filter((conversation) => conversation.customer_email === input.senderAddress)
      .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))[0]
    if (match) return match
  }

  const referenceCode = extractReferenceCode(input.subject)
  if (referenceCode) {
    const conversation = await input.store.findConversationByReference(referenceCode)
    if (conversation && conversation.customer_email === input.senderAddress) return conversation
  }

  return null
}

function validIso(value: string | null | undefined): string | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}
