import { displayName, type SupportAdmin } from "@/lib/support/auth"
import { assertConversationId } from "@/lib/support/conversations"
import { SupportError } from "@/lib/support/errors"
import {
  LINK_METHODS,
  LINK_NOTE_MAX,
  isIdentityVerified,
  isLinkMethod,
  isMeaningfulNote,
} from "@/lib/support/linking"
import type { SupportStore } from "@/lib/support/store"
import type { ConversationRow, CustomerProfileRow, SupportUser } from "@/lib/support/types"

const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const SEARCH_MIN = 2
const SEARCH_MAX = 100
const SEARCH_LIMIT = 10
const MATCH_LIMIT = 5
const RECENT_REDEMPTIONS = 5
const HISTORY_LIMIT = 20

export function assertUserId(id: unknown): asserts id is string {
  if (typeof id !== "string" || !USER_ID_PATTERN.test(id)) throw new SupportError(400, "invalid_customer")
}

/** Manual link/unlink writes columns and audit actions that only exist after the migration. */
async function requireLinking(store: SupportStore) {
  if (!(await store.hasCustomerLinking())) throw new SupportError(409, "customer_linking_unavailable")
}

function candidate(user: SupportUser) {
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

function profile(user: CustomerProfileRow) {
  return {
    ...candidate(user),
    firstName: user.first_name,
    lastName: user.last_name,
    mobile: user.mobile,
    postcode: user.zip_code,
    emailVerified: Boolean(user.email_verified_at),
    trialStart: user.trial_start,
    trialEnd: user.trial_end,
    currentPeriodEnd: user.current_period_end,
    cancelAtPeriodEnd: Boolean(user.cancel_at_period_end),
  }
}

function historyItem(row: ConversationRow) {
  return {
    id: row.id,
    referenceCode: row.reference_code,
    subject: row.subject,
    status: row.status,
    lastMessageAt: row.last_message_at,
    unreadCount: row.unread_count,
  }
}

function linkInfo(conversation: ConversationRow, linkedByName: string | null) {
  // Rows linked before the migration have no source; only the verified automatic path linked them.
  const source = conversation.customer_link_source ?? "auto_verified"
  const method = conversation.customer_link_method ?? null
  return {
    source,
    method,
    methodLabel: isLinkMethod(method) ? LINK_METHODS[method].label : null,
    note: conversation.customer_link_note ?? null,
    linkedAt: conversation.customer_linked_at ?? null,
    linkedBy: conversation.customer_linked_by
      ? { id: conversation.customer_linked_by, name: linkedByName ?? "Former admin" }
      : null,
    identityVerified: isIdentityVerified(source, method),
  }
}

/** Everything the CRM panel shows for one conversation. Read-only, and works before the migration. */
export async function getCustomerPanel(conversationId: string, store: SupportStore) {
  assertConversationId(conversationId)
  const conversation = await store.getConversation(conversationId)
  if (!conversation) throw new SupportError(404, "not_found")
  const linkingAvailable = await store.hasCustomerLinking()

  const linkedUser = conversation.customer_user_id ? await store.getCustomerProfile(conversation.customer_user_id) : null
  if (linkedUser && !linkedUser.is_deleted) {
    const [redemptions, history, linker] = await Promise.all([
      store.getRedemptions(linkedUser.id, RECENT_REDEMPTIONS),
      store.listConversationsForCustomer(linkedUser.id, HISTORY_LIMIT + 1),
      conversation.customer_linked_by ? store.getUser(conversation.customer_linked_by) : Promise.resolve(null),
    ])
    return {
      linkingAvailable,
      state: "linked" as const,
      customer: profile(linkedUser),
      link: linkInfo(conversation, linker ? displayName(linker) : null),
      redemptions,
      history: history.filter((row) => row.id !== conversation.id).slice(0, HISTORY_LIMIT).map(historyItem),
      possibleMatches: [],
    }
  }

  // Not linked (or linked to an account that was since deleted): show matches, never link them.
  const [matches, history] = await Promise.all([
    store.findUsersByExactEmail(conversation.customer_email, MATCH_LIMIT),
    store.listUnlinkedConversationsByEmail(conversation.customer_email, HISTORY_LIMIT + 1),
  ])
  return {
    linkingAvailable,
    state: linkedUser ? ("linked_account_deleted" as const) : ("unlinked" as const),
    customer: null,
    link: null,
    redemptions: null,
    history: history.filter((row) => row.id !== conversation.id).slice(0, HISTORY_LIMIT).map(historyItem),
    possibleMatches: matches.map((user) => ({
      ...candidate(user),
      reason: matches.length > 1 ? ("duplicate_email" as const) : ("email_match" as const),
    })),
  }
}

export async function searchCustomers(term: string | null, store: SupportStore) {
  const query = (term ?? "").trim().slice(0, SEARCH_MAX)
  if (query.length < SEARCH_MIN) return { customers: [] }
  const users = await store.searchUsers(query, SEARCH_LIMIT)
  return { customers: users.map(candidate) }
}

function readNote(value: unknown) {
  const note = typeof value === "string" ? value.trim() : ""
  if (note.length > LINK_NOTE_MAX) throw new SupportError(400, "link_note_too_long")
  if (!isMeaningfulNote(note)) throw new SupportError(400, "link_note_required")
  return note
}

function readExpected(value: unknown): string | null {
  if (value === null) return null
  assertUserId(value)
  return value
}

async function applyLink(store: SupportStore, input: Parameters<SupportStore["setCustomerLink"]>[0]) {
  const result = await store.setCustomerLink(input)
  if (result === "not_found") throw new SupportError(404, "not_found")
  if (result === "conflict") throw new SupportError(409, "link_conflict")
}

export async function linkCustomer(conversationId: string, input: unknown, admin: SupportAdmin, store: SupportStore) {
  assertConversationId(conversationId)
  await requireLinking(store)
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>
  assertUserId(body.userId)
  if (!("expectedUserId" in body)) throw new SupportError(400, "invalid_expected_customer")
  const expectedUserId = readExpected(body.expectedUserId)
  if (!isLinkMethod(body.method)) throw new SupportError(400, "invalid_link_method")
  const note = readNote(body.note)

  const conversation = await store.getConversation(conversationId)
  if (!conversation) throw new SupportError(404, "not_found")
  if (conversation.customer_user_id === body.userId) throw new SupportError(409, "already_linked")

  const target = await store.getUser(body.userId)
  // Only live customer accounts can be linked; staff and restaurant accounts carry no membership.
  if (!target || target.is_deleted || target.role !== "user") throw new SupportError(400, "invalid_customer")

  await applyLink(store, {
    conversationId,
    expectedUserId,
    userId: target.id,
    method: body.method,
    note,
    adminId: admin.id,
    details: {
      to: target.id,
      from: expectedUserId,
      method: body.method,
      note,
      previous_source: conversation.customer_link_source ?? (conversation.customer_user_id ? "auto_verified" : null),
    },
  })
  return getCustomerPanel(conversationId, store)
}

export async function unlinkCustomer(conversationId: string, input: unknown, admin: SupportAdmin, store: SupportStore) {
  assertConversationId(conversationId)
  await requireLinking(store)
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>
  assertUserId(body.expectedUserId)
  const note = readNote(body.note)

  const conversation = await store.getConversation(conversationId)
  if (!conversation) throw new SupportError(404, "not_found")

  await applyLink(store, {
    conversationId,
    expectedUserId: body.expectedUserId,
    userId: null,
    method: null,
    note: null,
    adminId: admin.id,
    details: {
      from: body.expectedUserId,
      note,
      previous_source: conversation.customer_link_source ?? "auto_verified",
      previous_method: conversation.customer_link_method ?? null,
    },
  })
  return getCustomerPanel(conversationId, store)
}

/** The Support Conversations section on /admin/users/[id]. */
export async function getCustomerSupportHistory(userId: string, store: SupportStore) {
  assertUserId(userId)
  const user = await store.getUser(userId)
  if (!user) throw new SupportError(404, "customer_not_found")
  const [linked, sameEmail] = await Promise.all([
    store.listConversationsForCustomer(userId, HISTORY_LIMIT),
    user.email ? store.listUnlinkedConversationsByEmail(user.email, HISTORY_LIMIT) : Promise.resolve([]),
  ])
  return {
    linked: linked.map((row) => ({ ...historyItem(row), linkSource: row.customer_link_source ?? "auto_verified" })),
    // Same address but never linked: shown separately because the sender was not verified.
    unlinkedSameEmail: sameEmail.map(historyItem),
  }
}
