import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js"
import { SupportError, SupportNotReadyError } from "@/lib/support/errors"
import type {
  AttachmentRow,
  AuditAction,
  AuditRow,
  ConversationListFilter,
  ConversationRow,
  MessageRow,
  NewAttachment,
  NewConversation,
  NewMessage,
  SupportUser,
} from "@/lib/support/types"

export type WebhookClaim = "claimed" | "duplicate" | "in_progress"

export interface SupportStore {
  claimWebhookEvent(svixId: string, eventType: string): Promise<WebhookClaim>
  completeWebhookEvent(svixId: string, status: "processed" | "ignored" | "failed", note?: string): Promise<void>

  getConversation(id: string): Promise<ConversationRow | null>
  findConversationByOrigin(resendEmailId: string): Promise<ConversationRow | null>
  findConversationByReference(referenceCode: string): Promise<ConversationRow | null>
  findConversationsByMessageIds(messageIds: string[]): Promise<ConversationRow[]>
  createConversation(input: NewConversation): Promise<{ conversation: ConversationRow; created: boolean }>
  updateConversation(id: string, patch: Partial<ConversationRow>): Promise<ConversationRow>
  listConversations(filter: ConversationListFilter): Promise<ConversationRow[]>
  countUnreadConversations(): Promise<number>
  recordInbound(conversationId: string, preview: string, at: string, countUnread: boolean): Promise<void>
  markRead(conversationId: string): Promise<void>

  getMessage(id: string): Promise<MessageRow | null>
  findMessageByResendEmailId(resendEmailId: string): Promise<MessageRow | null>
  findMessageByClientRequestId(clientRequestId: string): Promise<MessageRow | null>
  insertMessage(input: NewMessage): Promise<{ message: MessageRow; created: boolean }>
  updateMessage(id: string, patch: Partial<MessageRow>): Promise<MessageRow>
  listMessages(conversationId: string): Promise<MessageRow[]>
  latestInboundMessage(conversationId: string): Promise<MessageRow | null>

  insertAttachments(rows: NewAttachment[]): Promise<void>
  listAttachments(conversationId: string): Promise<AttachmentRow[]>
  getAttachment(id: string): Promise<AttachmentRow | null>

  insertAudit(row: { conversation_id: string; actor_admin_id: string; action: AuditAction; details: Record<string, unknown> }): Promise<void>
  listAudit(conversationId: string): Promise<AuditRow[]>

  getUser(id: string): Promise<SupportUser | null>
  getUsers(ids: string[]): Promise<SupportUser[]>
  findUserByEmail(email: string): Promise<SupportUser | null>
  listAdmins(): Promise<SupportUser[]>
}

const USER_COLUMNS = "id, email, first_name, last_name, role, is_deleted, subscription_status, is_trialing, created_at"
// Undefined table/function or a stale PostgREST schema cache: the migration has not been run.
const NOT_READY_CODES = new Set(["42P01", "42883", "PGRST202", "PGRST205"])
const UNIQUE_VIOLATION = "23505"

function fail(error: PostgrestError, operation: string): never {
  if (NOT_READY_CODES.has(error.code)) {
    throw new SupportNotReadyError("Support inbox tables are missing. Run the support inbox migration.")
  }
  console.error(`[support] Database operation failed: ${operation} (${error.code})`)
  throw new SupportError(500, "database_error")
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

export function createSupabaseSupportStore(getClient: () => Promise<SupabaseClient>): SupportStore {
  const db = async () => getClient()

  async function single<T>(query: PromiseLike<{ data: T | null; error: PostgrestError | null }>, op: string) {
    const { data, error } = await query
    if (error) fail(error, op)
    return data
  }

  const store: SupportStore = {
    async claimWebhookEvent(svixId, eventType) {
      const result = await single(
        (await db()).rpc("support_claim_webhook_event", { p_svix_id: svixId, p_event_type: eventType }),
        "claim_webhook_event",
      )
      return result as WebhookClaim
    },

    async completeWebhookEvent(svixId, status, note) {
      await single(
        (await db())
          .from("support_webhook_events")
          .update({ status, note: note ?? null, updated_at: new Date().toISOString() })
          .eq("svix_id", svixId),
        "complete_webhook_event",
      )
    },

    async getConversation(id) {
      return single((await db()).from("support_conversations").select("*").eq("id", id).maybeSingle(), "get_conversation")
    },

    async findConversationByOrigin(resendEmailId) {
      return single(
        (await db()).from("support_conversations").select("*").eq("origin_resend_email_id", resendEmailId).maybeSingle(),
        "find_conversation_by_origin",
      )
    },

    async findConversationByReference(referenceCode) {
      return single(
        (await db()).from("support_conversations").select("*").eq("reference_code", referenceCode).maybeSingle(),
        "find_conversation_by_reference",
      )
    },

    async findConversationsByMessageIds(messageIds) {
      if (messageIds.length === 0) return []
      const rows = await single(
        (await db()).from("support_messages").select("conversation_id").in("message_id", messageIds).limit(50),
        "find_messages_by_message_id",
      )
      const ids = Array.from(new Set((rows ?? []).map((row: { conversation_id: string }) => row.conversation_id)))
      if (ids.length === 0) return []
      return (await single((await db()).from("support_conversations").select("*").in("id", ids), "get_conversations")) ?? []
    },

    async createConversation(input) {
      const { data, error } = await (await db()).from("support_conversations").insert(input).select("*").single()
      if (!error) return { conversation: data as ConversationRow, created: true }
      if (error.code === UNIQUE_VIOLATION && input.origin_resend_email_id) {
        const existing = await store.findConversationByOrigin(input.origin_resend_email_id)
        if (existing) return { conversation: existing, created: false }
      }
      fail(error, "create_conversation")
    },

    async updateConversation(id, patch) {
      const data = await single(
        (await db()).from("support_conversations").update(patch).eq("id", id).select("*").single(),
        "update_conversation",
      )
      return data as unknown as ConversationRow
    },

    async listConversations(filter) {
      let query = (await db())
        .from("support_conversations")
        .select("*")
        .order("last_message_at", { ascending: false })
        .limit(filter.limit)
      if (filter.status) query = query.eq("status", filter.status)
      if (filter.assignedAdminId === "unassigned") query = query.is("assigned_admin_id", null)
      else if (filter.assignedAdminId) query = query.eq("assigned_admin_id", filter.assignedAdminId)
      if (filter.before) query = query.lt("last_message_at", filter.before)
      if (filter.search) {
        // Commas and parentheses would break PostgREST's or() syntax, so they are removed rather than escaped.
        const term = `%${escapeLike(filter.search.replace(/[,()]/g, " "))}%`
        query = query.or(`subject.ilike.${term},customer_email.ilike.${term},customer_name.ilike.${term}`)
      }
      return ((await single(query, "list_conversations")) ?? []) as ConversationRow[]
    },

    async countUnreadConversations() {
      const { count, error } = await (await db())
        .from("support_conversations")
        .select("id", { count: "exact", head: true })
        .gt("unread_count", 0)
      if (error) fail(error, "count_unread")
      return count ?? 0
    },

    async recordInbound(conversationId, preview, at, countUnread) {
      await single(
        (await db()).rpc("support_record_inbound", {
          p_conversation_id: conversationId,
          p_preview: preview,
          p_at: at,
          p_count_unread: countUnread,
        }),
        "record_inbound",
      )
    },

    async markRead(conversationId) {
      const now = new Date().toISOString()
      await single(
        (await db())
          .from("support_messages")
          .update({ read_at: now })
          .eq("conversation_id", conversationId)
          .eq("direction", "inbound")
          .is("read_at", null),
        "mark_messages_read",
      )
      await single(
        (await db()).from("support_conversations").update({ unread_count: 0 }).eq("id", conversationId),
        "reset_unread",
      )
    },

    async getMessage(id) {
      return single((await db()).from("support_messages").select("*").eq("id", id).maybeSingle(), "get_message")
    },

    async findMessageByResendEmailId(resendEmailId) {
      return single(
        (await db()).from("support_messages").select("*").eq("resend_email_id", resendEmailId).maybeSingle(),
        "find_message_by_resend_id",
      )
    },

    async findMessageByClientRequestId(clientRequestId) {
      return single(
        (await db()).from("support_messages").select("*").eq("client_request_id", clientRequestId).maybeSingle(),
        "find_message_by_client_request",
      )
    },

    async insertMessage(input) {
      const { data, error } = await (await db()).from("support_messages").insert(input).select("*").single()
      if (!error) return { message: data as MessageRow, created: true }
      if (error.code === UNIQUE_VIOLATION) {
        const existing =
          (input.resend_email_id && (await store.findMessageByResendEmailId(input.resend_email_id))) ||
          (input.client_request_id && (await store.findMessageByClientRequestId(input.client_request_id)))
        if (existing) return { message: existing, created: false }
      }
      fail(error, "insert_message")
    },

    async updateMessage(id, patch) {
      const data = await single(
        (await db()).from("support_messages").update(patch).eq("id", id).select("*").single(),
        "update_message",
      )
      return data as unknown as MessageRow
    },

    async listMessages(conversationId) {
      return ((await single(
        (await db())
          .from("support_messages")
          .select("*")
          .eq("conversation_id", conversationId)
          .order("created_at", { ascending: true })
          .limit(500),
        "list_messages",
      )) ?? []) as MessageRow[]
    },

    async latestInboundMessage(conversationId) {
      return single(
        (await db())
          .from("support_messages")
          .select("*")
          .eq("conversation_id", conversationId)
          .eq("direction", "inbound")
          .eq("is_auto_reply", false)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        "latest_inbound",
      )
    },

    async insertAttachments(rows) {
      if (rows.length === 0) return
      await single(
        (await db())
          .from("support_attachments")
          .upsert(rows, { onConflict: "resend_email_id,resend_attachment_id", ignoreDuplicates: true }),
        "insert_attachments",
      )
    },

    async listAttachments(conversationId) {
      return ((await single(
        (await db()).from("support_attachments").select("*").eq("conversation_id", conversationId),
        "list_attachments",
      )) ?? []) as AttachmentRow[]
    },

    async getAttachment(id) {
      return single((await db()).from("support_attachments").select("*").eq("id", id).maybeSingle(), "get_attachment")
    },

    async insertAudit(row) {
      await single((await db()).from("support_audit_log").insert(row), "insert_audit")
    },

    async listAudit(conversationId) {
      return ((await single(
        (await db())
          .from("support_audit_log")
          .select("*")
          .eq("conversation_id", conversationId)
          .order("created_at", { ascending: true })
          .limit(200),
        "list_audit",
      )) ?? []) as AuditRow[]
    },

    async getUser(id) {
      return single((await db()).from("users").select(USER_COLUMNS).eq("id", id).maybeSingle(), "get_user") as Promise<
        SupportUser | null
      >
    },

    async getUsers(ids) {
      if (ids.length === 0) return []
      return ((await single((await db()).from("users").select(USER_COLUMNS).in("id", ids), "get_users")) ??
        []) as SupportUser[]
    },

    async findUserByEmail(email) {
      const rows = (await single(
        (await db()).from("users").select(USER_COLUMNS).ilike("email", escapeLike(email)).limit(2),
        "find_user_by_email",
      )) as SupportUser[] | null
      // Two accounts sharing an address are ambiguous, so neither is linked automatically.
      return rows && rows.length === 1 && !rows[0].is_deleted ? rows[0] : null
    },

    async listAdmins() {
      const rows = (await single(
        (await db()).from("users").select(USER_COLUMNS).eq("role", "admin").order("first_name").limit(200),
        "list_admins",
      )) as SupportUser[] | null
      return (rows ?? []).filter((user) => !user.is_deleted)
    },
  }

  return store
}

let overrideStore: SupportStore | null = null
let defaultStore: SupportStore | null = null

/** Test hook. Ignored outside NODE_ENV=test so it can never swap the production store. */
export function setSupportStoreForTesting(store: SupportStore | null) {
  if (process.env.NODE_ENV !== "test") throw new Error("setSupportStoreForTesting is only available in tests")
  overrideStore = store
}

export function getSupportStore(): SupportStore {
  if (overrideStore && process.env.NODE_ENV === "test") return overrideStore
  defaultStore ??= createSupabaseSupportStore(async () => (await import("@/lib/supabase/admin")).supabaseAdmin)
  return defaultStore
}
