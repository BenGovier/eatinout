import { describe, expect, it } from "vitest"
import { handleResendWebhook } from "@/lib/support/inbound"
import { createFakeStore, makeUser } from "./fake-store"
import { createResend, receivedEvent, signWebhook, testConfig, type FakeReceivedEmail } from "./helpers"

const customerEmail: FakeReceivedEmail = {
  id: "email_1",
  from: "Jamie Diner <Jamie@Example.com>",
  subject: "Question about my membership",
  text: "Hi, how do I use my card?",
}

function setup(emails: FakeReceivedEmail[] = [customerEmail]) {
  const fake = createFakeStore()
  const { resend, get } = createResend(emails)
  const deps = { store: fake.store, config: testConfig(), resend }
  return { ...fake, get, deps }
}

describe("webhook verification", () => {
  it("rejects requests without Svix signature headers", async () => {
    const { deps, get } = setup()
    const result = await handleResendWebhook({ rawBody: receivedEvent("email_1"), headers: new Headers() }, deps)
    expect(result.status).toBe(400)
    expect(get).not.toHaveBeenCalled()
  })

  it("rejects a signature made with the wrong secret", async () => {
    const { deps, get, events } = setup()
    const body = receivedEvent("email_1")
    const headers = signWebhook(body, { secret: `whsec_${Buffer.from("not-the-real-secret-000").toString("base64")}` })
    const result = await handleResendWebhook({ rawBody: body, headers }, deps)
    expect(result.status).toBe(401)
    expect(get).not.toHaveBeenCalled()
    expect(events.size).toBe(0)
  })

  it("rejects a payload altered after signing", async () => {
    const { deps, messages } = setup()
    const headers = signWebhook(receivedEvent("email_1"))
    const result = await handleResendWebhook({ rawBody: receivedEvent("email_2"), headers }, deps)
    expect(result.status).toBe(401)
    expect(messages).toHaveLength(0)
  })

  it("rejects a replayed delivery with a stale timestamp", async () => {
    const { deps } = setup()
    const body = receivedEvent("email_1")
    const headers = signWebhook(body, { timestamp: Math.floor(Date.now() / 1000) - 60 * 60 })
    const result = await handleResendWebhook({ rawBody: body, headers }, deps)
    expect(result.status).toBe(401)
  })

  it("stores a verified email as a new open conversation, fetching the body from the API", async () => {
    const { deps, get, conversations, messages } = setup()
    const body = receivedEvent("email_1")
    const result = await handleResendWebhook({ rawBody: body, headers: signWebhook(body) }, deps)

    expect(result).toEqual({ status: 200, body: { ok: true, result: "processed" } })
    expect(get).toHaveBeenCalledWith("email_1", { html_format: "cid" }, expect.anything())
    expect(conversations).toHaveLength(1)
    expect(conversations[0]).toMatchObject({
      customer_email: "jamie@example.com",
      customer_name: "Jamie Diner",
      status: "open",
      unread_count: 1,
      sender_verified: true,
    })
    expect(conversations[0].reference_code).toMatch(/^EO-[A-Z2-9]{6}$/)
    expect(messages[0]).toMatchObject({ direction: "inbound", text_body: "Hi, how do I use my card?" })
  })
})

describe("duplicate deliveries", () => {
  it("acknowledges a repeated Svix delivery without processing it again", async () => {
    const { deps, get, messages } = setup()
    const body = receivedEvent("email_1")
    const headers = signWebhook(body, { id: "msg_repeat" })

    await handleResendWebhook({ rawBody: body, headers }, deps)
    const second = await handleResendWebhook({ rawBody: body, headers }, deps)

    expect(second).toEqual({ status: 200, body: { ok: true, duplicate: true } })
    expect(get).toHaveBeenCalledTimes(1)
    expect(messages).toHaveLength(1)
  })

  it("stores an email once even when it arrives under two different event IDs", async () => {
    const { deps, messages, conversations } = setup()
    const body = receivedEvent("email_1")
    await handleResendWebhook({ rawBody: body, headers: signWebhook(body, { id: "msg_a" }) }, deps)
    const second = await handleResendWebhook({ rawBody: body, headers: signWebhook(body, { id: "msg_b" }) }, deps)

    expect(second.status).toBe(200)
    expect(messages).toHaveLength(1)
    expect(conversations).toHaveLength(1)
    expect(conversations[0].unread_count).toBe(1)
  })

  it("asks Resend to retry while the same event is still being processed", async () => {
    const { deps, store } = setup()
    await store.claimWebhookEvent("msg_busy", "email.received")
    const body = receivedEvent("email_1")
    const result = await handleResendWebhook({ rawBody: body, headers: signWebhook(body, { id: "msg_busy" }) }, deps)
    expect(result.status).toBe(409)
  })

  it("returns 5xx when fetching the email fails, then succeeds on Resend's retry", async () => {
    const { deps, get, events, messages } = setup()
    get.mockResolvedValueOnce({ data: null, error: { name: "internal_server_error", message: "boom" } })
    const body = receivedEvent("email_1")
    const headers = signWebhook(body, { id: "msg_retry" })

    const first = await handleResendWebhook({ rawBody: body, headers }, deps)
    expect(first.status).toBe(502)
    expect(events.get("msg_retry")).toBe("failed")

    const retry = await handleResendWebhook({ rawBody: body, headers }, deps)
    expect(retry.status).toBe(200)
    expect(messages).toHaveLength(1)
  })
})

describe("safety filters", () => {
  async function deliver(email: FakeReceivedEmail, to?: string[]) {
    const context = setup([email])
    const body = receivedEvent(email.id, to)
    const result = await handleResendWebhook({ rawBody: body, headers: signWebhook(body) }, context.deps)
    return { ...context, result }
  }

  it("ignores mail addressed to an unknown recipient without fetching it", async () => {
    const { result, get, conversations } = await deliver(customerEmail, ["someone@else.com"])
    expect(result.body).toMatchObject({ result: "ignored" })
    expect(get).not.toHaveBeenCalled()
    expect(conversations).toHaveLength(0)
  })

  it("ignores mail from EatinOut's own addresses (forwarding loop)", async () => {
    const { result, conversations } = await deliver({ ...customerEmail, from: "EatinOut <info@eatinout.com>" })
    expect(result.body).toMatchObject({ result: "ignored" })
    expect(conversations).toHaveLength(0)
  })

  it("ignores a copy of our own support reply", async () => {
    const { result, conversations } = await deliver({ ...customerEmail, headers: { "X-EatinOut-Support": "reply" } })
    expect(result.body).toMatchObject({ result: "ignored" })
    expect(conversations).toHaveLength(0)
  })

  it("does not link an unauthenticated sender to the matching customer account", async () => {
    const context = setup([{ ...customerEmail, authentication: { spf: "fail", dkim: "fail", dmarc: "fail" } }])
    context.users.push(makeUser({ email: "jamie@example.com", role: "user" }))
    const body = receivedEvent("email_1")
    await handleResendWebhook({ rawBody: body, headers: signWebhook(body) }, context.deps)

    expect(context.conversations[0]).toMatchObject({ customer_user_id: null, sender_verified: false })
  })

  it("links an authenticated sender to their customer account", async () => {
    const context = setup()
    const customer = makeUser({ email: "jamie@example.com", role: "user" })
    context.users.push(customer)
    const body = receivedEvent("email_1")
    await handleResendWebhook({ rawBody: body, headers: signWebhook(body) }, context.deps)

    expect(context.conversations[0]).toMatchObject({ customer_user_id: customer.id, sender_verified: true })
  })

  it("does not count auto-replies as unread or link them to an account", async () => {
    const { conversations, messages } = await deliver({
      ...customerEmail,
      subject: "Automatic reply: Question",
      headers: { "Auto-Submitted": "auto-replied" },
    })
    expect(messages[0].is_auto_reply).toBe(true)
    expect(conversations[0].unread_count).toBe(0)
  })

  it("flags executable and HTML attachments as risky", async () => {
    const { attachments } = await deliver({
      ...customerEmail,
      attachments: [
        { id: "att_1", filename: "receipt.pdf", content_type: "application/pdf", size: 1000 },
        { id: "att_2", filename: "invoice.html", content_type: "text/html", size: 200 },
        { id: "att_3", filename: "setup.exe", content_type: "application/octet-stream", size: 5000 },
      ],
    })
    expect(attachments.map((a) => [a.filename, a.is_risky])).toEqual([
      ["receipt.pdf", false],
      ["invoice.html", true],
      ["setup.exe", true],
    ])
  })
})
