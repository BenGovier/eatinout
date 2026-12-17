import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js"
import { SupportError, SupportNotReadyError } from "@/lib/support/errors"
import type {
  AttachmentRow,
  AuditAction,
  AuditRow,
  ConversationListFilter,
  ConversationRow,
  CustomerProfileRow,
  MessageRow,
  NewAttachment,
  NewConversation,
  NewMessage,
  RedemptionRow,
  SetCustomerLinkInput,
  SetCustomerLinkResult,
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
  /** The single non-deleted customer (role "user") whose email exactly matches, or null when none or ambiguous. */
  findUserByEmail(email: string): Promise<SupportUser | null>
  listAdmins(): Promise<SupportUser[]>

  /** True once 20261204120000_support_customer_linking.sql has run. */
  hasCustomerLinking(): Promise<boolean>
  getCustomerProfile(id: string): Promise<CustomerProfileRow | null>
  /** Non-deleted accounts whose email matches exactly (case-insensitive). Never links anything. */
  findUsersByExactEmail(email: string, limit: number): Promise<SupportUser[]>
  searchUsers(term: string, limit: number): Promise<SupportUser[]>
  getRedemptions(userId: string, limit: number): Promise<{ total: number; recent: RedemptionRow[] }>
  listConversationsForCustomer(userId: string, limit: number): Promise<ConversationRow[]>
  listUnlinkedConversationsByEmail(email: string, limit: number): Promise<ConversationRow[]>
  setCustomerLink(input: SetCustomerLinkInput): Promise<SetCustomerLinkResult>
}

const USER_COLUMNS = "id, email, first_name, last_name, role, is_deleted, subscription_status, is_trialing, created_at"
const PROFILE_COLUMNS = `${USER_COLUMNS}, mobile, zip_code, email_verified_at, trial_start, trial_end, current_period_end, cancel_at_period_end`
const MISSING_COLUMN_CODES = new Set(["42703", "PGRST204"])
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
      // Staff and restaurant accounts are never auto-linked: only customer accounts carry membership data.
      return rows && rows.length === 1 && !rows[0].is_deleted && rows[0].role === "user" ? rows[0] : null
    },

    async listAdmins() {
      const rows = (await single(
        (await db()).from("users").select(USER_COLUMNS).eq("role", "admin").order("first_name").limit(200),
        "list_admins",
      )) as SupportUser[] | null
      return (rows ?? []).filter((user) => !user.is_deleted)
    },

    async hasCustomerLinking() {
      if (linkingReady) return true
      const { error } = await (await db()).from("support_conversations").select("customer_link_source").limit(1)
      if (!error) {
        linkingReady = true
        return true
      }
      if (MISSING_COLUMN_CODES.has(error.code)) return false
      fail(error, "check_customer_linking")
    },

    async getCustomerProfile(id) {
      return single(
        (await db()).from("users").select(PROFILE_COLUMNS).eq("id", id).maybeSingle(),
        "get_customer_profile",
      ) as Promise<CustomerProfileRow | null>
    },

    async findUsersByExactEmail(email, limit) {
      const rows = (await single(
        (await db()).from("users").select(USER_COLUMNS).ilike("email", escapeLike(email)).limit(limit + 5),
        "find_users_by_exact_email",
      )) as SupportUser[] | null
      return (rows ?? []).filter((user) => !user.is_deleted).slice(0, limit)
    },

    async searchUsers(term, limit) {
      const safe = escapeLike(term.replace(/[,()]/g, " ").trim())
      const pattern = `%${safe}%`
      const [first, ...rest] = term.trim().split(/\s+/)
      const filters = [`email.ilike.${pattern}`, `first_name.ilike.${pattern}`, `last_name.ilike.${pattern}`, `mobile.ilike.${pattern}`]
      // "Jamie Smith" should find first_name Jamie + last_name Smith.
      if (rest.length > 0) {
        const firstPattern = `%${escapeLike(first.replace(/[,()]/g, ""))}%`
        const lastPattern = `%${escapeLike(rest.join(" ").replace(/[,()]/g, ""))}%`
        filters.push(`and(first_name.ilike.${firstPattern},last_name.ilike.${lastPattern})`)
      }
      const rows = (await single(
        (await db())
          .from("users")
          .select(USER_COLUMNS)
          .or(filters.join(","))
          .eq("is_deleted", false)
          .order("created_at", { ascending: false })
          .limit(limit),
        "search_users",
      )) as SupportUser[] | null
      return rows ?? []
    },

    async getRedemptions(userId, limit) {
      const client = await db()
      // redeem_status = true is the actual redemption; offer_status is "redeemed" for claimed codes too.
      const [{ count, error: countError }, recentResult] = await Promise.all([
        client.from("wallets").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("redeem_status", true),
        client
          .from("wallets")
          .select("id, offer_id, restaurant_id, created_at, updated_at")
          .eq("user_id", userId)
          .eq("redeem_status", true)
          .order("updated_at", { ascending: false, nullsFirst: false })
          .limit(limit),
      ])
      if (countError) fail(countError, "count_redemptions")
      if (recentResult.error) fail(recentResult.error, "list_redemptions")
      const wallets = (recentResult.data ?? []) as Array<Omit<RedemptionRow, "offer_title" | "restaurant_name">>
      const offerIds = Array.from(new Set(wallets.map((w) => w.offer_id).filter((id): id is string => Boolean(id))))
      const restaurantIds = Array.from(new Set(wallets.map((w) => w.restaurant_id).filter((id): id is string => Boolean(id))))
      const [offers, restaurants] = await Promise.all([
        offerIds.length ? single(client.from("offers").select("id, title").in("id", offerIds), "redemption_offers") : [],
        restaurantIds.length
          ? single(client.from("restaurants").select("id, name").in("id", restaurantIds), "redemption_restaurants")
          : [],
      ])
      const offerTitles = new Map(((offers ?? []) as Array<{ id: string; title: string | null }>).map((o) => [o.id, o.title]))
      const restaurantNames = new Map(
        ((restaurants ?? []) as Array<{ id: string; name: string | null }>).map((r) => [r.id, r.name]),
      )
      return {
        total: count ?? 0,
        recent: wallets.map((wallet) => ({
          ...wallet,
          offer_title: (wallet.offer_id && offerTitles.get(wallet.offer_id)) || null,
          restaurant_name: (wallet.restaurant_id && restaurantNames.get(wallet.restaurant_id)) || null,
        })),
      }
    },

    async listConversationsForCustomer(userId, limit) {
      return ((await single(
        (await db())
          .from("support_conversations")
          .select("*")
          .eq("customer_user_id", userId)
          .order("last_message_at", { ascending: false })
          .limit(limit),
        "list_customer_conversations",
      )) ?? []) as ConversationRow[]
    },

    async listUnlinkedConversationsByEmail(email, limit) {
      return ((await single(
        (await db())
          .from("support_conversations")
          .select("*")
          .eq("customer_email", email.trim().toLowerCase())
          .is("customer_user_id", null)
          .order("last_message_at", { ascending: false })
          .limit(limit),
        "list_unlinked_conversations",
      )) ?? []) as ConversationRow[]
    },

    async setCustomerLink(input) {
      const result = await single(
        (await db()).rpc("support_set_customer_link", {
          p_conversation_id: input.conversationId,
          p_expected_user_id: input.expectedUserId,
          p_user_id: input.userId,
          p_method: input.method,
          p_note: input.note,
          p_admin_id: input.adminId,
          p_details: input.details,
        }),
        "set_customer_link",
      )
      return result as SetCustomerLinkResult
    },
  }

  let linkingReady = false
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
