import { displayName, type SupportAdmin } from "@/lib/support/auth"
import { SupportError } from "@/lib/support/errors"
import { messageNeedsRecovery } from "@/lib/support/recovery"
import type { SupportStore } from "@/lib/support/store"
import { classifySender } from "@/lib/support/verification"
import { CONVERSATION_STATUSES, type ConversationRow, type ConversationStatus, type SupportUser } from "@/lib/support/types"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

export function assertConversationId(id: string) {
  if (!UUID_PATTERN.test(id)) throw new SupportError(404, "not_found")
}

function isStatus(value: unknown): value is ConversationStatus {
  return typeof value === "string" && (CONVERSATION_STATUSES as readonly string[]).includes(value)
}

async function adminNames(store: SupportStore, ids: Array<string | null>) {
  const unique = Array.from(new Set(ids.filter((id): id is string => Boolean(id))))
  const users = await store.getUsers(unique)
  return new Map(users.map((user) => [user.id, displayName(user)]))
}

function summary(conversation: ConversationRow, names: Map<string, string>) {
  return {
    id: conversation.id,
    referenceCode: conversation.reference_code,
    subject: conversation.subject,
    customerEmail: conversation.customer_email,
    customerName: conversation.customer_name,
    senderVerified: conversation.sender_verified,
    status: conversation.status,
    unreadCount: conversation.unread_count,
    lastMessageAt: conversation.last_message_at,
    lastMessagePreview: conversation.last_message_preview,
    assignedAdmin: conversation.assigned_admin_id
      ? { id: conversation.assigned_admin_id, name: names.get(conversation.assigned_admin_id) ?? "Former admin" }
      : null,
  }
}

export async function listConversations(params: URLSearchParams, admin: SupportAdmin, store: SupportStore) {
  const status = params.get("status")
  const assigned = params.get("assigned")
  const search = params.get("q")?.trim().slice(0, 100) || undefined
  const before = params.get("before")

  const rows = await store.listConversations({
    status: isStatus(status) ? status : undefined,
    assignedAdminId: assigned === "me" ? admin.id : assigned === "unassigned" ? "unassigned" : undefined,
    search,
    before: before && !Number.isNaN(Date.parse(before)) ? new Date(before).toISOString() : undefined,
    limit: 50,
  })
  const names = await adminNames(store, rows.map((row) => row.assigned_admin_id))
  return {
    conversations: rows.map((row) => summary(row, names)),
    nextCursor: rows.length === 50 ? rows[rows.length - 1].last_message_at : null,
  }
}

function customerSummary(user: SupportUser) {
  return {
    id: user.id,
    name: displayName(user),
    email: user.email,
    role: user.role,
    subscriptionStatus: user.subscription_status,
    isTrialing: Boolean(user.is_trialing),
    memberSince: user.created_at,
  }
}

export async function getConversationDetail(id: string, store: SupportStore) {
  assertConversationId(id)
  const conversation = await store.getConversation(id)
  if (!conversation) throw new SupportError(404, "not_found")

  const [messages, attachments, audit] = await Promise.all([
    store.listMessages(id),
    store.listAttachments(id),
    store.listAudit(id),
  ])
  const customer = conversation.customer_user_id ? await store.getUser(conversation.customer_user_id) : null
  const names = await adminNames(store, [
    conversation.assigned_admin_id,
    ...messages.map((message) => message.sent_by_admin_id),
    ...audit.map((entry) => entry.actor_admin_id),
  ])

  return {
    conversation: summary(conversation, names),
    customer: customer && !customer.is_deleted ? customerSummary(customer) : null,
    messages: messages.map((message) => ({
      id: message.id,
      direction: message.direction,
      fromEmail: message.from_email,
      fromName: message.from_name,
      toEmails: message.to_emails,
      ccEmails: message.cc_emails,
      subject: message.subject,
      text: message.text_body,
      html: message.direction === "inbound" ? message.html_body : null,
      createdAt: message.created_at,
      deliveryStatus: message.delivery_status,
      deliveryErrorCode: message.delivery_error_code,
      senderVerified: message.sender_verified,
      verification:
        message.direction === "inbound"
          ? classifySender({ spf: message.auth_spf, dkim: message.auth_dkim, dmarc: message.auth_dmarc })
          : ("verified" as const),
      contentMissing: messageNeedsRecovery(message),
      authentication: { spf: message.auth_spf, dkim: message.auth_dkim, dmarc: message.auth_dmarc },
      isAutoReply: message.is_auto_reply,
      sentBy: message.sent_by_admin_id
        ? { id: message.sent_by_admin_id, name: names.get(message.sent_by_admin_id) ?? "Former admin" }
        : null,
      attachments: attachments
        .filter((attachment) => attachment.message_id === message.id)
        .map((attachment) => ({
          id: attachment.id,
          filename: attachment.filename,
          contentType: attachment.content_type,
          size: attachment.size_bytes,
          isRisky: attachment.is_risky,
        })),
    })),
    audit: audit.map((entry) => ({
      id: entry.id,
      action: entry.action,
      details: entry.details,
      createdAt: entry.created_at,
      actor: { id: entry.actor_admin_id, name: names.get(entry.actor_admin_id) ?? "Former admin" },
    })),
  }
}

export async function updateConversation(
  id: string,
  input: unknown,
  admin: SupportAdmin,
  store: SupportStore,
) {
  assertConversationId(id)
  const body = (input && typeof input === "object" ? input : {}) as { status?: unknown; assignedAdminId?: unknown }
  const conversation = await store.getConversation(id)
  if (!conversation) throw new SupportError(404, "not_found")

  const patch: Partial<ConversationRow> = {}
  const auditEntries: Array<{ action: "status_changed" | "assigned" | "unassigned"; details: Record<string, unknown> }> = []

  if (body.status !== undefined) {
    if (!isStatus(body.status)) throw new SupportError(400, "invalid_status")
    if (body.status !== conversation.status) {
      patch.status = body.status
      auditEntries.push({ action: "status_changed", details: { from: conversation.status, to: body.status } })
    }
  }

  if (body.assignedAdminId !== undefined) {
    const target = body.assignedAdminId
    if (target === null) {
      if (conversation.assigned_admin_id) {
        patch.assigned_admin_id = null
        auditEntries.push({ action: "unassigned", details: { from: conversation.assigned_admin_id } })
      }
    } else {
      if (typeof target !== "string" || !USER_ID_PATTERN.test(target)) throw new SupportError(400, "invalid_assignee")
      const assignee = await store.getUser(target)
      // Conversations can only be assigned to current admins.
      if (!assignee || assignee.role !== "admin" || assignee.is_deleted) throw new SupportError(400, "invalid_assignee")
      if (target !== conversation.assigned_admin_id) {
        patch.assigned_admin_id = target
        auditEntries.push({ action: "assigned", details: { from: conversation.assigned_admin_id, to: target } })
      }
    }
  }

  if (Object.keys(patch).length > 0) await store.updateConversation(id, patch)
  for (const entry of auditEntries) {
    await store.insertAudit({ conversation_id: id, actor_admin_id: admin.id, ...entry })
  }
  return getConversationDetail(id, store)
}

export async function listAssignableAdmins(store: SupportStore) {
  const admins = await store.listAdmins()
  return admins.map((user) => ({ id: user.id, name: displayName(user), email: user.email }))
}
