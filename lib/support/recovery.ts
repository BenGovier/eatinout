import { addressList, isAutomatedMessage, isRiskyAttachment, previewText } from "@/lib/support/email"
import { SupportError } from "@/lib/support/errors"
import {
  fetchReceivedEmail,
  MAX_SUBJECT_CHARS,
  NO_SUBJECT,
  resolveReceivedContent,
  type RawEmailFetcher,
  type ReceivedContent,
  type ReceivedEmail,
  type ResendClient,
} from "@/lib/support/received-content"
import type { SupportStore } from "@/lib/support/store"
import type { ConversationRow, MessageRow } from "@/lib/support/types"
import { classifySender } from "@/lib/support/verification"

const MAX_ATTACHMENTS = 50

/** An inbound message that was stored without its subject or body and can be fetched again from Resend. */
export function messageNeedsRecovery(message: MessageRow): boolean {
  if (message.direction !== "inbound" || !message.resend_email_id) return false
  return !message.subject.trim() || (!message.text_body.trim() && !message.html_body)
}

export function attachmentRows(email: ReceivedEmail, message: MessageRow) {
  return (email.attachments ?? []).slice(0, MAX_ATTACHMENTS).map((attachment) => ({
    message_id: message.id,
    conversation_id: message.conversation_id,
    resend_email_id: message.resend_email_id as string,
    resend_attachment_id: attachment.id,
    filename: attachment.filename?.slice(0, 255) ?? null,
    content_type: attachment.content_type?.slice(0, 255) ?? null,
    size_bytes: typeof attachment.size === "number" ? attachment.size : null,
    content_disposition: attachment.content_disposition ?? null,
    content_id: attachment.content_id ?? null,
    is_risky: isRiskyAttachment(attachment.filename, attachment.content_type),
  }))
}

/**
 * Fills in what an earlier ingest could not store. It only writes empty fields, never changes the
 * sender address (thread ownership depends on it), and skips attachments that already exist, so
 * running it any number of times leaves exactly one copy of everything.
 */
export async function applyRecoveredContent(
  message: MessageRow,
  email: ReceivedEmail,
  content: ReceivedContent,
  store: SupportStore,
): Promise<string[]> {
  const patch: Partial<MessageRow> = {}
  if (!message.subject.trim() && content.subject) patch.subject = content.subject
  if (!message.text_body.trim() && content.text.trim()) patch.text_body = content.text
  if (!message.html_body && content.html) patch.html_body = content.html
  if (!message.from_name && content.sender?.name && content.sender.address === message.from_email) {
    patch.from_name = content.sender.name
  }
  if (!message.message_id && content.messageId) patch.message_id = content.messageId
  if (!message.in_reply_to && content.inReplyTo) patch.in_reply_to = content.inReplyTo
  if (message.references_ids.length === 0 && content.references.length > 0) patch.references_ids = content.references
  if (message.to_emails.length === 0) {
    const to = addressList(email.to)
    if (to.length > 0) patch.to_emails = to
  }
  if (message.cc_emails.length === 0) {
    const cc = addressList(email.cc)
    if (cc.length > 0) patch.cc_emails = cc
  }

  const storedAuth = { spf: message.auth_spf, dkim: message.auth_dkim, dmarc: message.auth_dmarc }
  const hasStoredAuth = Boolean(storedAuth.spf || storedAuth.dkim || storedAuth.dmarc)
  const hasNewAuth = Boolean(content.authentication.spf || content.authentication.dkim || content.authentication.dmarc)
  if (!hasStoredAuth && hasNewAuth) {
    patch.auth_spf = content.authentication.spf
    patch.auth_dkim = content.authentication.dkim
    patch.auth_dmarc = content.authentication.dmarc
  }
  const verified = classifySender(hasStoredAuth ? storedAuth : content.authentication) === "verified"
  if (verified !== message.sender_verified) patch.sender_verified = verified

  const subject = patch.subject ?? message.subject
  const automated = message.is_auto_reply || isAutomatedMessage(content.headers, message.from_email, subject)
  if (automated !== message.is_auto_reply) patch.is_auto_reply = automated

  const changed = Object.keys(patch)
  const updated = changed.length > 0 ? await store.updateMessage(message.id, patch) : message

  const known = new Set(
    (await store.listAttachments(message.conversation_id))
      .filter((attachment) => attachment.message_id === message.id)
      .map((attachment) => attachment.resend_attachment_id),
  )
  const missingAttachments = attachmentRows(email, message).filter((row) => !known.has(row.resend_attachment_id))
  if (missingAttachments.length > 0) {
    await store.insertAttachments(missingAttachments)
    changed.push("attachments")
  }

  const conversation = await store.getConversation(message.conversation_id)
  if (conversation) {
    const conversationChanges = await repairConversation(conversation, updated, verified && !automated, store)
    changed.push(...conversationChanges)
  }
  return changed
}

async function repairConversation(
  conversation: ConversationRow,
  message: MessageRow,
  canLinkAccount: boolean,
  store: SupportStore,
): Promise<string[]> {
  const patch: Partial<ConversationRow> = {}
  const isOrigin = conversation.origin_resend_email_id === message.resend_email_id

  if (isOrigin && conversation.subject === NO_SUBJECT && message.subject.trim()) {
    patch.subject = message.subject.slice(0, MAX_SUBJECT_CHARS)
  }
  if (!conversation.last_message_preview.trim() && conversation.last_message_at === message.created_at) {
    const preview = previewText(message.text_body || message.subject)
    if (preview) patch.last_message_preview = preview
  }
  if (isOrigin && message.sender_verified && !conversation.sender_verified) patch.sender_verified = true
  if (canLinkAccount && !conversation.customer_user_id && conversation.customer_email === message.from_email) {
    const user = await store.findUserByEmail(message.from_email)
    if (user) patch.customer_user_id = user.id
  }

  if (Object.keys(patch).length === 0) return []
  await store.updateConversation(conversation.id, patch)
  return Object.keys(patch).map((field) => `conversation.${field}`)
}

/** Re-reads one stored inbound message from Resend and fills in anything missing. */
export async function recoverInboundMessage(
  messageId: string,
  deps: { store: SupportStore; resend: ResendClient; fetchRaw?: RawEmailFetcher },
): Promise<{ conversationId: string; updatedFields: string[] }> {
  const message = await deps.store.getMessage(messageId)
  if (!message || message.direction !== "inbound" || !message.resend_email_id) throw new SupportError(404, "not_found")

  const email = await fetchReceivedEmail(deps.resend, message.resend_email_id)
  const content = await resolveReceivedContent(email, { fetchRaw: deps.fetchRaw })
  const updatedFields = await applyRecoveredContent(message, email, content, deps.store)
  console.info(`[support] Recovery updated ${updatedFields.length} field(s) on an inbound message`)
  return { conversationId: message.conversation_id, updatedFields }
}
