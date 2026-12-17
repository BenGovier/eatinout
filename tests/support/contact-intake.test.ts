import { describe, expect, it } from "vitest"
import type { ContactEnquiry } from "@/lib/contact/contact-enquiry"
import { recordContactEnquiry } from "@/lib/support/contact-intake"
import { createFakeStore } from "./fake-store"

const userEnquiry: ContactEnquiry = {
  type: "user",
  name: "Sam Diner",
  email: "Sam@Example.com",
  enquiryType: "billing",
  message: "I was charged twice this month.",
}

describe("recordContactEnquiry", () => {
  it("stores a signed-out enquiry as an unread, unlinked inbox conversation", async () => {
    const { store } = createFakeStore()
    const { conversation, referenceCode } = await recordContactEnquiry(userEnquiry, null, store)

    const stored = await store.getConversation(conversation.id)
    expect(stored?.reference_code).toBe(referenceCode)
    expect(stored?.customer_email).toBe("sam@example.com")
    expect(stored?.customer_user_id).toBeNull()
    expect(stored?.sender_verified).toBe(false)
    expect(stored?.unread_count).toBe(1)
    expect(stored?.last_message_preview).toBe(userEnquiry.message)

    const messages = await store.listMessages(conversation.id)
    expect(messages).toHaveLength(1)
    expect(messages[0].direction).toBe("inbound")
    expect(messages[0].text_body).toContain("Topic: Billing Questions")
    expect(messages[0].text_body).toContain(userEnquiry.message)
    expect(messages[0].message_id).toMatch(/^<contact-.+@eatinout\.com>$/)
  })

  it("links a signed-in customer using the account email, not the typed one", async () => {
    const { store } = createFakeStore()
    const { conversation } = await recordContactEnquiry(
      { ...userEnquiry, email: "someone-else@example.com" },
      { userId: "user-1", email: "sam@example.com" },
      store,
    )

    const stored = await store.getConversation(conversation.id)
    expect(stored?.customer_user_id).toBe("user-1")
    expect(stored?.customer_email).toBe("sam@example.com")
    expect(stored?.sender_verified).toBe(true)
    expect(stored?.customer_link_source).toBe("auto_verified")
    const [message] = await store.listMessages(conversation.id)
    expect(message.from_email).toBe("sam@example.com")
  })

  it("omits link metadata before the customer-linking migration has run", async () => {
    const { store } = createFakeStore({ linkingMigrated: false })
    const { conversation } = await recordContactEnquiry(userEnquiry, { userId: "user-1", email: "sam@example.com" }, store)
    const stored = await store.getConversation(conversation.id)
    expect(stored?.customer_user_id).toBe("user-1")
    expect(stored?.customer_link_source ?? null).toBeNull()
  })

  it("includes restaurant details in the message body", async () => {
    const { store } = createFakeStore()
    const { conversation } = await recordContactEnquiry(
      {
        type: "restaurant",
        name: "Alex Chef",
        email: "alex@bistro.co.uk",
        phone: "07700 900123",
        restaurantName: "The Bistro",
        location: "Leeds",
        message: "We'd like to list our venue.",
      },
      null,
      store,
    )
    const [message] = await store.listMessages(conversation.id)
    expect(message.text_body).toContain("Restaurant/venue: The Bistro")
    expect(message.text_body).toContain("Location: Leeds")
    expect(message.text_body).toContain("Phone: 07700 900123")
  })

  it("throws when the store fails, so the route never reports success", async () => {
    const { store } = createFakeStore()
    store.insertMessage = async () => {
      throw new Error("database down")
    }
    await expect(recordContactEnquiry(userEnquiry, null, store)).rejects.toThrow("database down")
  })
})
