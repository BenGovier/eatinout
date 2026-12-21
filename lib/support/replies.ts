import { ResendMailError, type ResendMailMessage } from "@/lib/mail/resend"
import { MailConfigurationError } from "@/lib/mail/transport"
import type { SupportAdmin } from "@/lib/support/auth"
import { SUPPORT_MAILBOX_ADDRESS, type SupportConfig } from "@/lib/support/config"
import {
  buildReplyBodies,
  buildReplySubject,
  buildThreadHeaders,
  normalizeMessageId,
  parseAddress,
  previewText,
} from "@/lib/support/email"
import { SupportError } from "@/lib/support/errors"
import type { SupportStore } from "@/lib/support/store"
import type { DeliveryStatus, MessageRow } from "@/lib/support/types"

export const MAX_REPLY_CHARS = 10_000
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
// A reply still "sending" after this long was interrupted (e.g. a function timeout) and may be retried.
const STALE_SENDING_MS = 2 * 60 * 1000

export interface ReplyDeps {
  store: SupportStore
  config: SupportConfig
  send: (message: ResendMailMessage) => Promise<{ id: string }>
  now?: () => Date
}

export async function sendSupportReply(
  input: { conversationId: string; admin: SupportAdmin; body: unknown; clientRequestId: unknown },
  deps: ReplyDeps,
): Promise<{ message: MessageRow; duplicate: boolean }> {
  const { store, config } = deps
  const now = deps.now?.() ?? new Date()

  const body = typeof input.body === "string" ? input.body.replace(/\r\n/g, "\n").trim() : ""
  if (!body) throw new SupportError(400, "reply_body_required")
  if (body.length > MAX_REPLY_CHARS) throw new SupportError(400, "reply_too_long")
  if (typeof input.clientRequestId !== "string" || !UUID_PATTERN.test(input.clientRequestId)) {
    throw new SupportError(400, "invalid_client_request_id")
  }
  const clientRequestId = input.clientRequestId.toLowerCase()

  const conversation = await store.getConversation(input.conversationId)
  if (!conversation) throw new SupportError(404, "not_found")

  // The recipient always comes from the stored conversation, never from the request.
  const recipient = parseAddress(conversation.customer_email)?.address
  if (!recipient || config.ownAddresses.includes(recipient)) throw new SupportError(422, "invalid_recipient")

  let row = await store.findMessageByClientRequestId(clientRequestId)

  if (!row) {
    const parent = await store.latestInboundMessage(conversation.id)
    const thread = buildThreadHeaders(parent)
    const { html } = buildReplyBodies({
      body,
      quote: parent
        ? {
            from: parent.from_name ? `${parent.from_name} <${parent.from_email}>` : parent.from_email,
            sentAt: new Date(parent.created_at).toUTCString(),
            text: parent.text_body,
          }
        : null,
    })

    const inserted = await store.insertMessage({
      conversation_id: conversation.id,
      direction: "outbound",
      resend_email_id: null,
      message_id: null,
      in_reply_to: thread?.inReplyTo ?? null,
      references_ids: thread?.references ?? [],
      from_email: SUPPORT_MAILBOX_ADDRESS,
      from_name: "EatinOut",
      to_emails: [recipient],
      cc_emails: [],
      subject: buildReplySubject(parent?.subject || conversation.subject, conversation.reference_code),
      text_body: body,
      html_body: html,
      sent_by_admin_id: input.admin.id,
      client_request_id: clientRequestId,
      delivery_status: "sending",
      delivery_error_code: null,
      auth_spf: null,
      auth_dkim: null,
      auth_dmarc: null,
      sender_verified: true,
      is_auto_reply: false,
    })
    row = inserted.message
    if (!inserted.created) return resolveExisting(row, conversation.id, now, deps, input.admin)
  } else {
    return resolveExisting(row, conversation.id, now, deps, input.admin)
  }

  return deliver(row, deps, input.admin, now)
}

/** A repeated submission of the same reply: never sends twice, but may retry a failed attempt. */
async function resolveExisting(row: MessageRow, conversationId: string, now: Date, deps: ReplyDeps, admin: SupportAdmin) {
  if (row.conversation_id !== conversationId || row.direction !== "outbound") {
    throw new SupportError(409, "client_request_id_conflict")
  }
  if (row.delivery_status === "sending" && now.getTime() - new Date(row.updated_at).getTime() < STALE_SENDING_MS) {
    throw new SupportError(409, "reply_in_progress")
  }
  if (row.delivery_status !== "sending" && row.delivery_status !== "failed") return { message: row, duplicate: true }

  const retrying = await deps.store.updateMessage(row.id, { delivery_status: "sending", delivery_error_code: null })
  return deliver(retrying, deps, admin, now)
}

async function deliver(row: MessageRow, deps: ReplyDeps, admin: SupportAdmin, now: Date) {
  const { store } = deps
  const recipient = row.to_emails[0]

  try {
    const { id } = await deps.send({
      to: recipient,
      subject: row.subject,
      html: row.html_body ?? "",
      text: `${row.text_body}\n\nEatinOut Support`,
      headers: { "X-EatinOut-Support": "reply" },
      threading: row.in_reply_to ? { inReplyTo: row.in_reply_to, references: row.references_ids } : undefined,
      // Derived from the stored row, so every retry of this reply reuses the same key and Resend
      // delivers it at most once even if an earlier attempt's response was lost.
      idempotencyKey: `support-reply/${row.id}`,
    })

    const sent = await store.updateMessage(row.id, { delivery_status: "sent", resend_email_id: id, delivery_error_code: null })
    await store.insertAudit({
      conversation_id: row.conversation_id,
      actor_admin_id: admin.id,
      action: "reply_sent",
      details: { message_id: row.id },
    })

    const conversation = await store.getConversation(row.conversation_id)
    if (conversation) {
      const nextStatus = conversation.status === "open" ? "pending" : conversation.status
      await store.updateConversation(conversation.id, {
        status: nextStatus,
        last_message_at: now.toISOString(),
        last_message_preview: previewText(row.text_body),
      })
      if (nextStatus !== conversation.status) {
        await store.insertAudit({
          conversation_id: conversation.id,
          actor_admin_id: admin.id,
          action: "status_changed",
          details: { from: conversation.status, to: nextStatus, reason: "reply_sent" },
        })
      }
    }

    return { message: sent, duplicate: false }
  } catch (error) {
    const code =
      error instanceof ResendMailError
        ? (error.code ?? error.stage).slice(0, 64)
        : error instanceof MailConfigurationError
          ? "mail_not_configured"
          : "send_failed"

    await store.updateMessage(row.id, { delivery_status: "failed", delivery_error_code: code })
    await store.insertAudit({
      conversation_id: row.conversation_id,
      actor_admin_id: admin.id,
      action: "reply_failed",
      details: { message_id: row.id, code },
    })
    throw new SupportError(502, "reply_send_failed")
  }
}

const DELIVERY_STATUS_BY_EVENT: Record<string, DeliveryStatus> = {
  "email.sent": "sent",
  "email.delivery_delayed": "delivery_delayed",
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.complained": "complained",
  "email.failed": "failed",
  "email.suppressed": "failed",
}

export const DELIVERY_EVENT_TYPES = new Set(Object.keys(DELIVERY_STATUS_BY_EVENT))

// Events can arrive out of order; a later-stage status is never overwritten by an earlier one.
const STATUS_RANK: Record<DeliveryStatus, number> = {
  received: 0,
  sending: 0,
  sent: 1,
  delivery_delayed: 2,
  delivered: 3,
  bounced: 4,
  complained: 4,
  failed: 4,
}

/** Updates delivery status for support replies only. Events for other EatinOut emails are ignored. */
export async function applyDeliveryEvent(
  type: string,
  data: { email_id: string; message_id?: string },
  store: SupportStore,
): Promise<{ status: "processed" | "ignored"; note?: string }> {
  const status = DELIVERY_STATUS_BY_EVENT[type]
  if (!status || !data?.email_id) return { status: "ignored", note: "unhandled_event_type" }

  const message = await store.findMessageByResendEmailId(data.email_id)
  if (!message || message.direction !== "outbound") return { status: "ignored", note: "not_support_email" }

  const patch: Partial<MessageRow> = {}
  if (!message.message_id) {
    const messageId = normalizeMessageId(data.message_id)
    // Storing our own Message-ID lets the customer's next reply thread on In-Reply-To directly.
    if (messageId) patch.message_id = messageId
  }
  if (STATUS_RANK[status] >= STATUS_RANK[message.delivery_status] && status !== message.delivery_status) {
    patch.delivery_status = status
    patch.delivery_error_code = STATUS_RANK[status] === 4 ? type.replace("email.", "") : null
  }

  if (Object.keys(patch).length === 0) return { status: "processed", note: "no_change" }
  await store.updateMessage(message.id, patch)
  return { status: "processed" }
}
