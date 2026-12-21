import { describe, expect, it, vi } from "vitest"
import { handleResendWebhook } from "@/lib/support/inbound"
import { sendSupportReply } from "@/lib/support/replies"
import { createFakeStore, makeUser } from "./fake-store"
import { createResend, receivedEvent, signWebhook, testConfig, type FakeReceivedEmail } from "./helpers"

const CLIENT_REQUEST_ID = "6f1c2a7e-8d4b-4c3a-9e21-0b5d7f3a1c11"

function setup() {
  const fake = createFakeStore()
  const emails: FakeReceivedEmail[] = []
  const { resend } = createResend(emails)
  const config = testConfig()
  const admin = makeUser()
  fake.users.push(admin)

  async function receive(email: FakeReceivedEmail) {
    emails.push(email)
    const body = receivedEvent(email.id)
    return handleResendWebhook({ rawBody: body, headers: signWebhook(body) }, { store: fake.store, config, resend })
  }

  return { ...fake, config, admin, receive }
}

const first: FakeReceivedEmail = {
  id: "email_first",
  from: "jamie@example.com",
  subject: "Booking question",
  text: "First message",
  message_id: "<first@mail.example.com>",
}

describe("conversation threading", () => {
  it("adds a reply to the existing conversation via In-Reply-To", async () => {
    const { receive, conversations, messages } = setup()
    await receive(first)
    await receive({
      id: "email_second",
      from: "jamie@example.com",
      subject: "Re: Booking question",
      text: "Follow-up",
      headers: { "In-Reply-To": "<first@mail.example.com>", References: "<first@mail.example.com>" },
    })

    expect(conversations).toHaveLength(1)
    expect(messages).toHaveLength(2)
    expect(messages[1]).toMatchObject({ in_reply_to: "<first@mail.example.com>", references_ids: ["<first@mail.example.com>"] })
    expect(conversations[0].unread_count).toBe(2)
  })

  it("threads on the References chain when In-Reply-To is missing", async () => {
    const { receive, conversations } = setup()
    await receive(first)
    await receive({
      id: "email_second",
      from: "jamie@example.com",
      subject: "Another question",
      headers: { References: "<unknown@elsewhere.com> <first@mail.example.com>" },
    })
    expect(conversations).toHaveLength(1)
  })

  it("starts a new conversation when a different sender references someone else's thread", async () => {
    const { receive, conversations } = setup()
    await receive(first)
    await receive({
      id: "email_spoof",
      from: "attacker@evil.example",
      subject: "Re: Booking question",
      headers: { "In-Reply-To": "<first@mail.example.com>" },
    })

    expect(conversations).toHaveLength(2)
    expect(conversations[1].customer_email).toBe("attacker@evil.example")
  })

  it("threads on the [Ref: EO-XXXXXX] subject tag only for the same customer", async () => {
    const { receive, conversations } = setup()
    await receive(first)
    const tag = `[Ref: ${conversations[0].reference_code}]`

    await receive({ id: "email_tag", from: "jamie@example.com", subject: `Re: Booking question ${tag}` })
    expect(conversations).toHaveLength(1)

    await receive({ id: "email_tag_spoof", from: "other@example.com", subject: `Re: Booking question ${tag}` })
    expect(conversations).toHaveLength(2)
  })

  it("sends replies with In-Reply-To/References and threads the customer's answer to our reply", async () => {
    const { receive, store, config, admin, conversations, messages } = setup()
    await receive({ ...first, headers: { References: "<root@mail.example.com>" } })
    const conversation = conversations[0]

    const send = vi.fn(async () => ({ id: "resend_out_1" }))
    await sendSupportReply(
      {
        conversationId: conversation.id,
        admin: { id: admin.id, name: "Alex Admin", email: admin.email },
        body: "Thanks Jamie!",
        clientRequestId: CLIENT_REQUEST_ID,
      },
      { store, config, send },
    )

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "jamie@example.com",
        subject: `Re: Booking question [Ref: ${conversation.reference_code}]`,
        threading: {
          inReplyTo: "<first@mail.example.com>",
          references: ["<root@mail.example.com>", "<first@mail.example.com>"],
        },
        headers: { "X-EatinOut-Support": "reply" },
      }),
    )

    // Resend's email.sent event reports our outgoing Message-ID; the next customer reply uses it.
    const sentEvent = JSON.stringify({
      type: "email.sent",
      data: { email_id: "resend_out_1", message_id: "<out-1@resend.eatinout.com>" },
    })
    const { resend } = createResend()
    await handleResendWebhook({ rawBody: sentEvent, headers: signWebhook(sentEvent) }, { store, config, resend })
    expect(messages[1].message_id).toBe("<out-1@resend.eatinout.com>")

    await receive({
      id: "email_answer",
      from: "jamie@example.com",
      subject: "Re: Booking",
      headers: { "In-Reply-To": "<out-1@resend.eatinout.com>" },
    })
    expect(conversations).toHaveLength(1)
    expect(conversations[0].status).toBe("open")
  })
})
