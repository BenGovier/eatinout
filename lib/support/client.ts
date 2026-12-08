import type { SenderVerification } from "@/lib/support/verification"

export type { SenderVerification }

export type ConversationStatus = "open" | "pending" | "resolved"

export interface ConversationSummary {
  id: string
  referenceCode: string
  subject: string
  customerEmail: string
  customerName: string | null
  senderVerified: boolean
  status: ConversationStatus
  unreadCount: number
  lastMessageAt: string
  lastMessagePreview: string
  assignedAdmin: { id: string; name: string } | null
}

export interface ConversationPage {
  conversations: ConversationSummary[]
  nextCursor: string | null
}

export interface SupportMessage {
  id: string
  direction: "inbound" | "outbound"
  fromEmail: string
  fromName: string | null
  toEmails: string[]
  ccEmails: string[]
  subject: string
  text: string
  html: string | null
  createdAt: string
  deliveryStatus: string
  deliveryErrorCode: string | null
  senderVerified: boolean
  verification: SenderVerification
  /** Stored without its subject or body; it can be fetched again from Resend. */
  contentMissing: boolean
  authentication: { spf: string | null; dkim: string | null; dmarc: string | null }
  isAutoReply: boolean
  sentBy: { id: string; name: string } | null
  attachments: Array<{ id: string; filename: string | null; contentType: string | null; size: number | null; isRisky: boolean }>
}

export interface ConversationDetail {
  conversation: ConversationSummary
  customer: {
    id: string
    name: string
    email: string | null
    role: string | null
    subscriptionStatus: string | null
    isTrialing: boolean
    memberSince: string | null
  } | null
  messages: SupportMessage[]
  audit: Array<{
    id: string
    action: string
    details: Record<string, unknown>
    createdAt: string
    actor: { id: string; name: string }
  }>
}

export interface CustomerCandidate {
  id: string
  name: string
  email: string | null
  role: string | null
  subscriptionStatus: string | null
  isTrialing: boolean
  memberSince: string | null
}

export interface CustomerProfile extends CustomerCandidate {
  firstName: string | null
  lastName: string | null
  mobile: string | null
  postcode: string | null
  emailVerified: boolean
  trialStart: string | null
  trialEnd: string | null
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
}

export interface CustomerHistoryItem {
  id: string
  referenceCode: string
  subject: string
  status: ConversationStatus
  lastMessageAt: string
  unreadCount: number
}

export interface CustomerLinkInfo {
  source: "auto_verified" | "manual"
  method: string | null
  methodLabel: string | null
  note: string | null
  linkedAt: string | null
  linkedBy: { id: string; name: string } | null
  identityVerified: boolean
}

export interface CustomerPanelData {
  linkingAvailable: boolean
  state: "linked" | "unlinked" | "linked_account_deleted"
  customer: CustomerProfile | null
  link: CustomerLinkInfo | null
  redemptions: {
    total: number
    recent: Array<{
      id: string
      offer_title: string | null
      restaurant_name: string | null
      created_at: string | null
      updated_at: string | null
    }>
  } | null
  history: CustomerHistoryItem[]
  possibleMatches: Array<CustomerCandidate & { reason: "email_match" | "duplicate_email" }>
}

export type SupportSummary =
  | { configured: false; missing: string[] }
  | { configured: true; unreadConversations: number; inboundAddress: string; adminId: string }

export class SupportRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code)
  }
}

export async function supportFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new SupportRequestError(response.status, (data as { error?: string }).error ?? "request_failed")
  return data as T
}

const ERROR_MESSAGES: Record<string, string> = {
  unauthorized: "Your admin session has expired. Sign in again.",
  forbidden: "Only administrators can use the support inbox.",
  cross_origin_request: "This request was blocked because it did not come from the admin portal.",
  support_inbox_not_configured: "The support inbox is not configured yet.",
  reply_send_failed: "Resend could not send this reply. Your text is kept — press Send again to retry. It will not be sent twice.",
  reply_in_progress: "This reply is still being sent. Wait a moment before trying again.",
  reply_too_long: "Replies are limited to 10,000 characters.",
  reply_body_required: "Write a reply before sending.",
  invalid_recipient: "This conversation has no valid customer address to reply to.",
  invalid_assignee: "That team member can no longer be assigned.",
  not_found: "This conversation no longer exists.",
  customer_linking_unavailable: "Customer linking is not available until the support CRM migration has been applied.",
  link_conflict: "Someone else changed this conversation's customer link. The panel has been refreshed — check it and try again.",
  already_linked: "This conversation is already linked to that customer.",
  invalid_customer: "That account can't be linked. Only active customer accounts can be linked.",
  invalid_link_method: "Choose how you verified the customer.",
  invalid_expected_customer: "Refresh the conversation and try again.",
  link_note_required: "Describe the check you performed in a sentence (at least 20 characters and 3 different words).",
  link_note_too_long: "Keep the explanation under 500 characters.",
  customer_not_found: "This customer account no longer exists.",
}

export function describeError(error: unknown): string {
  if (error instanceof SupportRequestError) return ERROR_MESSAGES[error.code] ?? `Request failed (${error.code}).`
  return "Something went wrong. Check your connection and try again."
}
