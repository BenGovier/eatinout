import { describe, expect, it, vi } from "vitest"
import { ResendMailError, type ResendMailMessage } from "@/lib/mail/resend"
import { MailConfigurationError } from "@/lib/mail/transport"
import { SupportError } from "@/lib/support/errors"
import { applyDeliveryEvent, sendSupportReply } from "@/lib/support/replies"
import { createFakeStore, makeUser } from "./fake-store"
import { testConfig } from "./helpers"

const REQUEST_ID = "0b7e8f52-3c1d-4a9e-8f00-6d2c1b4a5e77"

async function setup(customerEmail = "jamie@example.com") {
  const fake = createFakeStore()
  const admin = makeUser()
  fake.users.push(admin)
  const { conversation } = await fake.store.createConversation({
    reference_code: "EO-ABC234",
    subject: "Help",
    customer_email: customerEmail,
    customer_name: "Jamie",
    customer_user_id: null,
    sender_verified: true,
    origin_resend_email_id: "email_origin",
    last_message_at: "2026-12-01T09:00:00.000Z",
    last_message_preview: "",
  })
  const send = vi.fn<(message: ResendMailMessage) => Promise<{ id: string }>>(async () => ({ id: "resend_sent_1" }))
  const deps = { store: fake.store, config: testConfig(), send }
  const reply = (overrides: { body?: unknown; clientRequestId?: unknown; conversationId?: string } = {}) =>
    sendSupportReply(
      {
        conversationId: overrides.conversationId ?? conversation.id,
        admin: { id: admin.id, name: "Alex Admin", email: admin.email },
        body: "body" in overrides ? overrides.body : "We have fixed your account.",
        clientRequestId: "clientRequestId" in overrides ? overrides.clientRequestId : REQUEST_ID,
      },
      deps,
    )
  return { ...fake, admin, conversation, send, deps, reply }
}

async function expectSupportError(promise: Promise<unknown>, status: number, code: string) {
  await expect(promise).rejects.toBeInstanceOf(SupportError)
  await promise.catch((error: SupportError) => {
    expect(error.status).toBe(status)
    expect(error.code).toBe(code)
  })
}

describe("sending replies", () => {
  it("validates the body and request ID before doing anything", async () => {
    const { reply, send, messages } = await setup()
    await expectSupportError(reply({ body: "   " }), 400, "reply_body_required")
    await expectSupportError(reply({ body: "x".repeat(10_001) }), 400, "reply_too_long")
    await expectSupportError(reply({ clientRequestId: "not-a-uuid" }), 400, "invalid_client_request_id")
    await expectSupportError(reply({ conversationId: "8c2d7a51-0000-4000-8000-000000000000" }), 404, "not_found")
    expect(send).not.toHaveBeenCalled()
    expect(messages).toHaveLength(0)
  })

  it("sends to the stored customer address, records the admin and moves Open to Pending", async () => {
    const { reply, send, messages, audit, conversations, admin } = await setup()
    const result = await reply()

    expect(send).toHaveBeenCalledTimes(1)
    const sent = send.mock.calls[0][0]
    expect(sent.to).toBe("jamie@example.com")
    expect(sent.idempotencyKey).toBe(`support-reply/${messages[0].id}`)
    expect(sent.html).toContain("We have fixed your account.")

    expect(result.duplicate).toBe(false)
    expect(messages[0]).toMatchObject({
      direction: "outbound",
      from_email: "info@eatinout.com",
      delivery_status: "sent",
      resend_email_id: "resend_sent_1",
      sent_by_admin_id: admin.id,
    })
    expect(conversations[0].status).toBe("pending")
    expect(audit.map((a) => [a.action, a.actor_admin_id])).toEqual([
      ["reply_sent", admin.id],
      ["status_changed", admin.id],
    ])
  })

  it("escapes HTML in the admin's reply", async () => {
    const { reply, send } = await setup()
    await reply({ body: "<script>alert(1)</script>" })
    expect(send.mock.calls[0][0].html).not.toContain("<script>")
    expect(send.mock.calls[0][0].html).toContain("&lt;script&gt;")
  })

  it("never sends the same reply twice when it is resubmitted", async () => {
    const { reply, send, messages } = await setup()
    await reply()
    const again = await reply()

    expect(send).toHaveBeenCalledTimes(1)
    expect(again.duplicate).toBe(true)
    expect(messages).toHaveLength(1)
  })

  it("refuses a second submission while the first is still sending", async () => {
    const { reply, send } = await setup()
    let release: (value: { id: string }) => void = () => undefined
    send.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))

    const firstAttempt = reply()
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    await expectSupportError(reply(), 409, "reply_in_progress")

    release({ id: "resend_sent_1" })
    await firstAttempt
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("rejects reusing a request ID for a different conversation", async () => {
    const context = await setup()
    await context.reply()
    const { conversation: other } = await context.store.createConversation({
      ...context.conversation,
      origin_resend_email_id: "email_other",
      reference_code: "EO-XYZ789",
    })
    await expectSupportError(context.reply({ conversationId: other.id }), 409, "client_request_id_conflict")
  })

  it("records a failed send, audits it, and retries with the same idempotency key", async () => {
    const { reply, send, messages, audit, conversations } = await setup()
    send.mockRejectedValueOnce(new ResendMailError({ stage: "send", status: 500, code: "internal_server_error" }))

    await expectSupportError(reply(), 502, "reply_send_failed")
    expect(messages[0]).toMatchObject({ delivery_status: "failed", delivery_error_code: "internal_server_error" })
    expect(audit.at(-1)).toMatchObject({ action: "reply_failed" })
    expect(conversations[0].status).toBe("open")

    const retry = await reply()
    expect(retry.duplicate).toBe(false)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0].idempotencyKey).toBe(send.mock.calls[0][0].idempotencyKey)
    expect(messages).toHaveLength(1)
    expect(messages[0].delivery_status).toBe("sent")
  })

  it("reports missing mail configuration without leaking details", async () => {
    const { reply, send, messages } = await setup()
    send.mockRejectedValueOnce(new MailConfigurationError())
    await expectSupportError(reply(), 502, "reply_send_failed")
    expect(messages[0].delivery_error_code).toBe("mail_not_configured")
  })

  it("refuses to reply to EatinOut's own addresses", async () => {
    const { reply, send } = await setup("info@eatinout.com")
    await expectSupportError(reply(), 422, "invalid_recipient")
    expect(send).not.toHaveBeenCalled()
  })
})

describe("delivery status events", () => {
  it("never downgrades a later status when events arrive out of order", async () => {
    const { reply, store, messages } = await setup()
    await reply()

    await applyDeliveryEvent("email.delivered", { email_id: "resend_sent_1" }, store)
    await applyDeliveryEvent("email.delivery_delayed", { email_id: "resend_sent_1" }, store)
    expect(messages[0].delivery_status).toBe("delivered")

    await applyDeliveryEvent("email.bounced", { email_id: "resend_sent_1" }, store)
    expect(messages[0]).toMatchObject({ delivery_status: "bounced", delivery_error_code: "bounced" })
  })

  it("leaves a reply as sent, never delivered, until a matching delivery event arrives", async () => {
    const { reply, store, messages } = await setup()
    await reply()
    expect(messages[0].delivery_status).toBe("sent")

    // The receiving team's webhook never sees delivery events for mail sent by the sending team,
    // and an event for any other email ID must not touch this reply.
    await applyDeliveryEvent("email.delivered", { email_id: "other_team_email" }, store)
    expect(messages[0].delivery_status).toBe("sent")
  })

  it("ignores delivery events for EatinOut emails that are not support replies", async () => {
    const { store } = await setup()
    const result = await applyDeliveryEvent("email.delivered", { email_id: "welcome_email" }, store)
    expect(result).toEqual({ status: "ignored", note: "not_support_email" })
  })
})
