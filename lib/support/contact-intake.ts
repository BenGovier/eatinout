import { randomUUID } from "node:crypto"
import { buildContactEnquirySubject, ENQUIRY_TYPE_LABELS, type ContactEnquiry } from "@/lib/contact/contact-enquiry"
import { generateReferenceCode, normalizeEmail } from "@/lib/support/email"
import type { SupportStore } from "@/lib/support/store"
import type { ConversationRow } from "@/lib/support/types"

export interface ContactCustomer {
  userId: string
  email: string
}

export interface ContactIntakeResult {
  conversation: ConversationRow
  referenceCode: string
}

const PREVIEW_LENGTH = 140

function enquiryBody(enquiry: ContactEnquiry): string {
  const details =
    enquiry.type === "user"
      ? [`Topic: ${ENQUIRY_TYPE_LABELS[enquiry.enquiryType]}`]
      : [
          "Topic: Restaurant/venue partnership",
          `Restaurant/venue: ${enquiry.restaurantName}`,
          `Location: ${enquiry.location}`,
          `Phone: ${enquiry.phone}`,
        ]
  return `${details.join("\n")}\n\n${enquiry.message}`
}

/**
 * Stores a website contact form submission as a new support conversation, the same records the
 * Resend inbound webhook creates. Messages from a signed-in customer are linked to their account,
 * because the session proves who they are. Signed-out messages stay unlinked for staff to review.
 * Throws when the inbox is unavailable so the caller never reports a submission that was not stored.
 */
export async function recordContactEnquiry(
  enquiry: ContactEnquiry,
  customer: ContactCustomer | null,
  store: SupportStore,
  now: Date = new Date(),
): Promise<ContactIntakeResult> {
  const receivedAt = now.toISOString()
  const customerEmail = normalizeEmail(customer?.email ?? enquiry.email)
  const subject = buildContactEnquirySubject(enquiry)
  const body = enquiryBody(enquiry)
  const linked = customer !== null
  const linkMetadata =
    linked && (await store.hasCustomerLinking())
      ? { customer_link_source: "auto_verified" as const, customer_linked_at: receivedAt }
      : {}

  const { conversation } = await store.createConversation({
    reference_code: generateReferenceCode(),
    subject,
    customer_email: customerEmail,
    customer_name: enquiry.name,
    customer_user_id: customer?.userId ?? null,
    sender_verified: linked,
    origin_resend_email_id: null,
    last_message_at: receivedAt,
    last_message_preview: "",
    ...linkMetadata,
  })

  await store.insertMessage({
    conversation_id: conversation.id,
    direction: "inbound",
    resend_email_id: null,
    message_id: `<contact-${randomUUID()}@eatinout.com>`,
    in_reply_to: null,
    references_ids: [],
    from_email: customerEmail,
    from_name: enquiry.name,
    to_emails: [],
    cc_emails: [],
    subject,
    text_body: body,
    html_body: null,
    sent_by_admin_id: null,
    client_request_id: null,
    delivery_status: "received",
    delivery_error_code: null,
    auth_spf: null,
    auth_dkim: null,
    auth_dmarc: null,
    sender_verified: linked,
    is_auto_reply: false,
    created_at: receivedAt,
  })

  await store.recordInbound(conversation.id, enquiry.message.slice(0, PREVIEW_LENGTH), receivedAt, true)

  return { conversation, referenceCode: conversation.reference_code }
}
