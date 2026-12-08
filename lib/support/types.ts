export const CONVERSATION_STATUSES = ["open", "pending", "resolved"] as const
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number]

export type MessageDirection = "inbound" | "outbound"

export type DeliveryStatus =
  | "received"
  | "sending"
  | "sent"
  | "delivery_delayed"
  | "delivered"
  | "bounced"
  | "complained"
  | "failed"

export type AuditAction =
  | "reply_sent"
  | "reply_failed"
  | "status_changed"
  | "assigned"
  | "unassigned"
  | "customer_linked"
  | "customer_unlinked"

export type CustomerLinkSource = "auto_verified" | "manual"

export interface ConversationRow {
  id: string
  reference_code: string
  subject: string
  customer_email: string
  customer_name: string | null
  customer_user_id: string | null
  sender_verified: boolean
  status: ConversationStatus
  assigned_admin_id: string | null
  unread_count: number
  last_message_at: string
  last_message_preview: string
  origin_resend_email_id: string | null
  created_at: string
  updated_at: string
  // Added by 20261204120000_support_customer_linking.sql; absent until that migration has run.
  customer_link_source?: CustomerLinkSource | null
  customer_link_method?: string | null
  customer_link_note?: string | null
  customer_linked_by?: string | null
  customer_linked_at?: string | null
}

export interface MessageRow {
  id: string
  conversation_id: string
  direction: MessageDirection
  resend_email_id: string | null
  message_id: string | null
  in_reply_to: string | null
  references_ids: string[]
  from_email: string
  from_name: string | null
  to_emails: string[]
  cc_emails: string[]
  subject: string
  text_body: string
  html_body: string | null
  sent_by_admin_id: string | null
  client_request_id: string | null
  delivery_status: DeliveryStatus
  delivery_error_code: string | null
  auth_spf: string | null
  auth_dkim: string | null
  auth_dmarc: string | null
  sender_verified: boolean
  is_auto_reply: boolean
  read_at: string | null
  created_at: string
  updated_at: string
}

export interface AttachmentRow {
  id: string
  message_id: string
  conversation_id: string
  resend_email_id: string
  resend_attachment_id: string
  filename: string | null
  content_type: string | null
  size_bytes: number | null
  content_disposition: string | null
  content_id: string | null
  is_risky: boolean
  created_at: string
}

export interface AuditRow {
  id: number
  conversation_id: string
  actor_admin_id: string
  action: AuditAction
  details: Record<string, unknown>
  created_at: string
}

/** The subset of public.users the inbox reads. */
export interface SupportUser {
  id: string
  email: string | null
  first_name: string | null
  last_name: string | null
  role: string | null
  is_deleted: boolean | null
  subscription_status: string | null
  is_trialing: boolean | null
  created_at: string | null
}

/** The wider read of public.users shown in the CRM panel. */
export interface CustomerProfileRow extends SupportUser {
  mobile: string | null
  zip_code: string | null
  email_verified_at: string | null
  trial_start: string | null
  trial_end: string | null
  current_period_end: string | null
  cancel_at_period_end: boolean | null
}

/** A wallets row with redeem_status = true, which is what counts as an actual redemption. */
export interface RedemptionRow {
  id: string
  offer_id: string | null
  restaurant_id: string | null
  created_at: string | null
  updated_at: string | null
  offer_title: string | null
  restaurant_name: string | null
}

export interface SetCustomerLinkInput {
  conversationId: string
  expectedUserId: string | null
  /** null unlinks. */
  userId: string | null
  method: string | null
  note: string | null
  adminId: string
  details: Record<string, unknown>
}

export type SetCustomerLinkResult = "ok" | "conflict" | "not_found"

export type NewConversation = Pick<
  ConversationRow,
  | "reference_code"
  | "subject"
  | "customer_email"
  | "customer_name"
  | "customer_user_id"
  | "sender_verified"
  | "origin_resend_email_id"
  | "last_message_at"
  | "last_message_preview"
> &
  Pick<ConversationRow, "customer_link_source" | "customer_linked_at">

export type NewMessage = Omit<MessageRow, "id" | "created_at" | "updated_at" | "read_at"> & {
  created_at?: string
}

export type NewAttachment = Omit<AttachmentRow, "id" | "created_at">

export interface ConversationListFilter {
  status?: ConversationStatus
  assignedAdminId?: string | "unassigned"
  search?: string
  before?: string
  limit: number
}
