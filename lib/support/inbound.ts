import type { SupportConfig } from "@/lib/support/config"
import {
  addressList,
  extractReferenceCode,
  generateReferenceCode,
  isAutomatedMessage,
  previewText,
} from "@/lib/support/email"
import { SupportError, SupportNotReadyError } from "@/lib/support/errors"
import {
  fetchReceivedEmail,
  isContentEmpty,
  NO_SUBJECT,
  resolveReceivedContent,
  type RawEmailFetcher,
  type ResendClient,
} from "@/lib/support/received-content"
import { applyRecoveredContent, attachmentRows, messageNeedsRecovery } from "@/lib/support/recovery"
import { applyDeliveryEvent, DELIVERY_EVENT_TYPES } from "@/lib/support/replies"
import type { SupportStore } from "@/lib/support/store"
import type { ConversationRow } from "@/lib/support/types"

export type { ResendClient } from "@/lib/support/received-content"

export const MAX_WEBHOOK_BODY_BYTES = 1_000_000
/** Resend retries a failed webhook after 5s, 5m, 30m and 2h, so this covers several attempts. */
export const CONTENT_PENDING_RETRY_WINDOW_MS = 3 * 60 * 60 * 1000
const SVIX_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/

export interface WebhookDeps {
  store: SupportStore
  config: SupportConfig
  resend: ResendClient
  fetchRaw?: RawEmailFetcher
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

  const existing = await store.findMessageByResendEmailId(data.email_id)
  if (existing && !messageNeedsRecovery(existing)) return { status: "processed", note: "duplicate_email" }

  // The webhook carries metadata only; the content is fetched over the authenticated Receiving API.
  const email = await fetchReceivedEmail(deps.resend, data.email_id)
  const content = await resolveReceivedContent(email, { fetchRaw: deps.fetchRaw })

  // A repeat delivery of an email that was stored incompletely fills in the gaps instead of skipping it.
  if (existing) {
    const updated = await applyRecoveredContent(existing, email, content, store)
    return { status: "processed", note: updated.length > 0 ? "repaired_email" : "duplicate_email" }
  }

  const { sender, subject, text, html, headers, authentication, messageId, inReplyTo, references } = content
  if (!sender) return { status: "ignored", note: "invalid_sender" }

  // Mail from our own addresses is either a forwarding loop or a "Forward" rule that rewrote the
  // sender to info@ (use "Redirect" instead). Either way it must not become a customer conversation.
  if (config.ownAddresses.includes(sender.address)) return { status: "ignored", note: "own_address" }
  if (headers["x-eatinout-support"]) return { status: "ignored", note: "own_reply_loop" }

  const now = deps.now?.() ?? new Date()
  const receivedAt = validIso(email.created_at) ?? validIso(data.created_at) ?? now.toISOString()

  // Nothing readable at all means Resend has not finished parsing the message. Failing the webhook
  // makes Resend retry it later; after the retry window the email is stored and can be recovered.
  const attachmentCount = email.attachments?.length ?? 0
  if (isContentEmpty(content, attachmentCount) && now.getTime() - Date.parse(receivedAt) < CONTENT_PENDING_RETRY_WINDOW_MS) {
    throw new SupportError(503, "resend_content_pending")
  }

  // An automatic link proves the mail server, not the person; the CRM panel shows it as
  // "email authenticated", never as identity-verified.
  // Only a DKIM or DMARC pass proves the sender. "gray" or missing results are not proof of spoofing,
  // but they are not proof of identity either, so such mail is never linked to a customer account.
  const senderVerified = content.verification === "verified"
  const automated = isAutomatedMessage(headers, sender.address, subject)

  let conversation = await findThread({ store, senderAddress: sender.address, messageId, inReplyTo, references, subject })

  if (!conversation) {
    const linkedUser = senderVerified && !automated ? await store.findUserByEmail(sender.address) : null
    const result = await store.createConversation({
      reference_code: generateReferenceCode(),
      subject: subject || NO_SUBJECT,
      customer_email: sender.address,
      customer_name: sender.name,
      customer_user_id: linkedUser?.id ?? null,
      sender_verified: senderVerified,
      origin_resend_email_id: data.email_id,
      last_message_at: receivedAt,
      last_message_preview: "",
      ...(linkedUser ? await autoLinkMetadata(store, receivedAt) : {}),
    })
    conversation = result.conversation
  } else if (senderVerified && !automated && !conversation.customer_user_id) {
    const linkedUser = await store.findUserByEmail(sender.address)
    if (linkedUser) {
      conversation = await store.updateConversation(conversation.id, {
        customer_user_id: linkedUser.id,
        sender_verified: true,
        ...(await autoLinkMetadata(store, receivedAt)),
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
    auth_spf: authentication.spf,
    auth_dkim: authentication.dkim,
    auth_dmarc: authentication.dmarc,
    sender_verified: senderVerified,
    is_auto_reply: automated,
    created_at: receivedAt,
  })
  if (!created) return { status: "processed", note: "duplicate_email" }

  await store.insertAttachments(attachmentRows(email, message))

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

/** Link metadata columns only exist after the customer-linking migration; before that, link as before. */
async function autoLinkMetadata(store: SupportStore, linkedAt: string) {
  if (!(await store.hasCustomerLinking())) return {}
  return { customer_link_source: "auto_verified" as const, customer_linked_at: linkedAt }
}
