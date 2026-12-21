import { randomUUID } from "node:crypto"
import type { SupportStore, WebhookClaim } from "@/lib/support/store"
import type {
  AttachmentRow,
  AuditRow,
  ConversationRow,
  CustomerProfileRow,
  MessageRow,
  RedemptionRow,
  SupportUser,
} from "@/lib/support/types"

type EventStatus = "processing" | "processed" | "ignored" | "failed"

/** Copied from the customer-linking migration; customer-linking.test.ts asserts they stay in sync. */
export const SQL_LINK_METHODS: readonly string[] = ["phone_verified", "account_details_verified", "other_verified"]
export const SQL_NOTE_PATTERN = /(\p{L}{2,}\P{L}+){2}\p{L}{2,}/u

/** In-memory SupportStore with the same uniqueness guarantees as the SQL migration. */
export function createFakeStore(options: { linkingMigrated: boolean } = { linkingMigrated: true }) {
  const conversations: ConversationRow[] = []
  const messages: MessageRow[] = []
  const attachments: AttachmentRow[] = []
  const audit: AuditRow[] = []
  const users: SupportUser[] = []
  const profiles = new Map<string, Partial<CustomerProfileRow>>()
  const redemptions: Array<RedemptionRow & { user_id: string }> = []
  const events = new Map<string, EventStatus>()
  let clock = Date.now()
  const tick = () => new Date((clock = Math.max(clock + 1, Date.now()))).toISOString()

  const store: SupportStore = {
    async claimWebhookEvent(svixId): Promise<WebhookClaim> {
      const current = events.get(svixId)
      if (current === "processed" || current === "ignored") return "duplicate"
      if (current === "processing") return "in_progress"
      events.set(svixId, "processing")
      return "claimed"
    },
    async completeWebhookEvent(svixId, status) {
      events.set(svixId, status)
    },

    async getConversation(id) {
      return conversations.find((c) => c.id === id) ?? null
    },
    async findConversationByOrigin(resendEmailId) {
      return conversations.find((c) => c.origin_resend_email_id === resendEmailId) ?? null
    },
    async findConversationByReference(code) {
      return conversations.find((c) => c.reference_code === code) ?? null
    },
    async findConversationsByMessageIds(ids) {
      const conversationIds = new Set(
        messages.filter((m) => m.message_id && ids.includes(m.message_id)).map((m) => m.conversation_id),
      )
      return conversations.filter((c) => conversationIds.has(c.id))
    },
    async createConversation(input) {
      const existing = input.origin_resend_email_id
        ? conversations.find((c) => c.origin_resend_email_id === input.origin_resend_email_id)
        : undefined
      if (existing) return { conversation: existing, created: false }
      const now = tick()
      const conversation: ConversationRow = {
        ...input,
        id: randomUUID(),
        status: "open",
        assigned_admin_id: null,
        unread_count: 0,
        created_at: now,
        updated_at: now,
      }
      conversations.push(conversation)
      return { conversation, created: true }
    },
    async updateConversation(id, patch) {
      const conversation = conversations.find((c) => c.id === id)
      if (!conversation) throw new Error("conversation not found")
      Object.assign(conversation, patch, { updated_at: tick() })
      return conversation
    },
    async listConversations(filter) {
      const search = filter.search?.toLowerCase()
      return conversations
        .filter((c) => !filter.status || c.status === filter.status)
        .filter((c) =>
          !filter.assignedAdminId
            ? true
            : filter.assignedAdminId === "unassigned"
              ? c.assigned_admin_id === null
              : c.assigned_admin_id === filter.assignedAdminId,
        )
        .filter((c) => !search || [c.customer_email, c.subject, c.reference_code].some((v) => v.toLowerCase().includes(search)))
        .filter((c) => !filter.before || c.last_message_at < filter.before)
        .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))
        .slice(0, filter.limit)
    },
    async countUnreadConversations() {
      return conversations.filter((c) => c.unread_count > 0).length
    },
    async recordInbound(conversationId, preview, at, countUnread) {
      const conversation = conversations.find((c) => c.id === conversationId)
      if (!conversation) return
      conversation.last_message_at = at
      conversation.last_message_preview = preview
      if (countUnread) {
        conversation.unread_count += 1
        conversation.status = "open"
      }
    },
    async markRead(conversationId) {
      const conversation = conversations.find((c) => c.id === conversationId)
      if (conversation) conversation.unread_count = 0
    },

    async getMessage(id) {
      return messages.find((m) => m.id === id) ?? null
    },
    async findMessageByResendEmailId(id) {
      return messages.find((m) => m.resend_email_id === id) ?? null
    },
    async findMessageByClientRequestId(id) {
      return messages.find((m) => m.client_request_id === id) ?? null
    },
    async insertMessage(input) {
      const existing = messages.find(
        (m) =>
          (input.resend_email_id && m.resend_email_id === input.resend_email_id) ||
          (input.client_request_id && m.client_request_id === input.client_request_id),
      )
      if (existing) return { message: existing, created: false }
      const now = tick()
      const message: MessageRow = { ...input, id: randomUUID(), read_at: null, created_at: input.created_at ?? now, updated_at: now }
      messages.push(message)
      return { message, created: true }
    },
    async updateMessage(id, patch) {
      const message = messages.find((m) => m.id === id)
      if (!message) throw new Error("message not found")
      Object.assign(message, patch, { updated_at: tick() })
      return message
    },
    async listMessages(conversationId) {
      return messages.filter((m) => m.conversation_id === conversationId)
    },
    async latestInboundMessage(conversationId) {
      return (
        messages
          .filter((m) => m.conversation_id === conversationId && m.direction === "inbound")
          .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null
      )
    },

    async insertAttachments(rows) {
      for (const row of rows) attachments.push({ ...row, id: randomUUID(), created_at: tick() })
    },
    async listAttachments(conversationId) {
      return attachments.filter((a) => a.conversation_id === conversationId)
    },
    async getAttachment(id) {
      return attachments.find((a) => a.id === id) ?? null
    },

    async insertAudit(row) {
      audit.push({ ...row, id: audit.length + 1, created_at: tick() })
    },
    async listAudit(conversationId) {
      return audit.filter((a) => a.conversation_id === conversationId)
    },

    async getUser(id) {
      return users.find((u) => u.id === id) ?? null
    },
    async getUsers(ids) {
      return users.filter((u) => ids.includes(u.id))
    },
    async findUserByEmail(email) {
      return users.find((u) => u.email?.toLowerCase() === email.toLowerCase() && !u.is_deleted) ?? null
    },
    async listAdmins() {
      return users.filter((u) => u.role === "admin" && !u.is_deleted)
    },

    async hasCustomerLinking() {
      return options.linkingMigrated
    },
    async getCustomerProfile(id) {
      const user = users.find((u) => u.id === id)
      if (!user) return null
      return {
        mobile: null,
        zip_code: null,
        email_verified_at: null,
        trial_start: null,
        trial_end: null,
        current_period_end: null,
        cancel_at_period_end: null,
        ...user,
        ...profiles.get(id),
      }
    },
    async findUsersByExactEmail(email, limit) {
      return users.filter((u) => u.email?.toLowerCase() === email.toLowerCase() && !u.is_deleted).slice(0, limit)
    },
    async searchUsers(term, limit) {
      const needle = term.trim().toLowerCase()
      return users
        .filter((u) => !u.is_deleted)
        .filter((u) => {
          const mobile = profiles.get(u.id)?.mobile ?? ""
          const fullName = `${u.first_name ?? ""} ${u.last_name ?? ""}`.toLowerCase()
          return [u.email ?? "", u.first_name ?? "", u.last_name ?? "", mobile, fullName].some((v) => v.toLowerCase().includes(needle))
        })
        .slice(0, limit)
    },
    async getRedemptions(userId, limit) {
      const mine = redemptions.filter((r) => r.user_id === userId)
      return { total: mine.length, recent: mine.slice(0, limit).map(({ user_id: _userId, ...row }) => row) }
    },
    async listConversationsForCustomer(userId, limit) {
      return conversations
        .filter((c) => c.customer_user_id === userId)
        .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))
        .slice(0, limit)
    },
    async listUnlinkedConversationsByEmail(email, limit) {
      return conversations
        .filter((c) => c.customer_user_id === null && c.customer_email.toLowerCase() === email.toLowerCase())
        .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))
        .slice(0, limit)
    },
    // Mirrors public.support_set_customer_link: compare-and-set plus its audit row, all or nothing.
    async setCustomerLink(input) {
      const conversation = conversations.find((c) => c.id === input.conversationId)
      if (!conversation) return "not_found"
      if (conversation.customer_user_id !== input.expectedUserId) return "conflict"
      const now = tick()
      if (input.userId === null) {
        Object.assign(conversation, {
          customer_user_id: null,
          customer_link_source: null,
          customer_link_method: null,
          customer_link_note: null,
          customer_linked_by: null,
          customer_linked_at: null,
          updated_at: now,
        })
      } else {
        // Mirrors the migration's method and manual_link_complete CHECK constraints.
        const note = input.note?.trim() ?? ""
        if (
          !SQL_LINK_METHODS.includes(input.method ?? "") ||
          note.length < 20 ||
          note.length > 500 ||
          !SQL_NOTE_PATTERN.test(input.note ?? "")
        ) {
          throw new Error("23514: support_conversations check constraint violated")
        }
        Object.assign(conversation, {
          customer_user_id: input.userId,
          customer_link_source: "manual",
          customer_link_method: input.method,
          customer_link_note: input.note,
          customer_linked_by: input.adminId,
          customer_linked_at: now,
          updated_at: now,
        })
      }
      audit.push({
        id: audit.length + 1,
        conversation_id: input.conversationId,
        actor_admin_id: input.adminId,
        action: input.userId === null ? "customer_unlinked" : "customer_linked",
        details: input.details,
        created_at: now,
      } as AuditRow)
      return "ok"
    },
  }

  // A database hands out copies; sharing references here would hide bugs that compare before/after rows.
  const isolated = new Proxy(store, {
    get(target, key) {
      const method = target[key as keyof SupportStore] as (...args: unknown[]) => Promise<unknown>
      return async (...args: unknown[]) => structuredClone(await method(...structuredClone(args)))
    },
  })

  return { store: isolated, conversations, messages, attachments, audit, users, events, profiles, redemptions, options }
}

export function makeUser(overrides: Partial<SupportUser> = {}): SupportUser {
  return {
    id: randomUUID(),
    email: "admin@eatinout.com",
    first_name: "Alex",
    last_name: "Admin",
    role: "admin",
    is_deleted: false,
    subscription_status: null,
    is_trialing: null,
    created_at: "2025-01-01T00:00:00Z",
    ...overrides,
  }
}
