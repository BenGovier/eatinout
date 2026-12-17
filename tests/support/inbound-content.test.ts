import { describe, expect, it, vi } from "vitest"
import { getConversationDetail } from "@/lib/support/conversations"
import { CONTENT_PENDING_RETRY_WINDOW_MS, handleResendWebhook } from "@/lib/support/inbound"
import { recoverInboundMessage } from "@/lib/support/recovery"
import { classifySender, normalizeAuthResult } from "@/lib/support/verification"
import { createFakeStore, makeUser } from "./fake-store"
import { createResend, INBOUND_ADDRESS, signWebhook, testConfig, type FakeReceivedEmail } from "./helpers"

const RECEIVED_AT = "2026-12-01T09:00:00.000Z"
const LATER = new Date(Date.parse(RECEIVED_AT) + CONTENT_PENDING_RETRY_WINDOW_MS + 60_000)

/** The `email.received` payload exactly as Resend documents it: metadata only, never the body. */
function realReceivedEvent(emailId: string, overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    type: "email.received",
    created_at: RECEIVED_AT,
    data: {
      email_id: emailId,
      created_at: RECEIVED_AT,
      from: "Jamie Diner <jamie@example.com>",
      to: [INBOUND_ADDRESS],
      bcc: [],
      cc: [],
      received_for: [],
      message_id: `<${emailId}@mail.example.com>`,
      subject: "Card not scanning",
      attachments: [],
      ...overrides,
    },
  })
}

/** A Receiving API response shaped like the documented GET /emails/receiving/{id} body. */
function receivingApiEmail(overrides: Partial<FakeReceivedEmail> = {}): FakeReceivedEmail {
  return {
    id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c",
    from: "Jamie Diner <jamie@example.com>",
    to: [INBOUND_ADDRESS],
    cc: [],
    subject: "Card not scanning",
    text: "Hi, my membership card isn't scanning at the till.\n\nThanks, Jamie",
    html: "<p>Hi, my membership card isn't scanning at the till.</p><p>Thanks, Jamie</p>",
    message_id: "<CAF1234567@mail.gmail.com>",
    headers: {
      "Return-Path": "jamie@example.com",
      "MIME-Version": "1.0",
      Subject: "Card not scanning",
      From: "Jamie Diner <jamie@example.com>",
    },
    received_for: [],
    authentication: { spf: "pass", dkim: "pass", dmarc: "pass" },
    raw: {
      download_url: "https://example.resend.com/receiving/raw/4ef9a417?Signature=abc",
      expires_at: "2026-12-01T10:00:00.000Z",
    },
    attachments: [],
    created_at: RECEIVED_AT,
    ...overrides,
  }
}

const RAW_MIME = [
  "From: Jamie Diner <jamie@example.com>",
  `To: ${INBOUND_ADDRESS}`,
  "Subject: =?UTF-8?Q?Caf=C3=A9_voucher_question?=",
  "Message-ID: <raw-1@mail.example.com>",
  "MIME-Version: 1.0",
  'Content-Type: multipart/alternative; boundary="b1"',
  "",
  "--b1",
  "Content-Type: text/plain; charset=UTF-8",
  "Content-Transfer-Encoding: quoted-printable",
  "",
  "Hi, my caf=C3=A9 voucher isn't showing in the app.",
  "--b1",
  "Content-Type: text/html; charset=UTF-8",
  "",
  "<p>Hi, my caf\u00e9 voucher isn't showing in the app.</p>",
  "--b1--",
  "",
].join("\r\n")

function rawFetcher(body: string | null = RAW_MIME) {
  return vi.fn(async () => (body === null ? null : (new TextEncoder().encode(body).buffer as ArrayBuffer)))
}

function setup(emails: FakeReceivedEmail[], options: { now?: Date; fetchRaw?: ReturnType<typeof rawFetcher> } = {}) {
  const fake = createFakeStore()
  const { resend, get } = createResend(emails)
  const fetchRaw = options.fetchRaw ?? rawFetcher()
  const deps = {
    store: fake.store,
    config: testConfig(),
    resend,
    fetchRaw,
    now: () => options.now ?? new Date(Date.parse(RECEIVED_AT) + 5_000),
  }
  return { ...fake, get, fetchRaw, deps, emails }
}

async function deliver(deps: Parameters<typeof handleResendWebhook>[1], body: string, svixId?: string) {
  return handleResendWebhook({ rawBody: body, headers: signWebhook(body, { id: svixId }) }, deps)
}

describe("sender authentication classification", () => {
  it("treats Resend's documented values correctly", () => {
    expect(classifySender({ spf: "pass", dkim: "pass", dmarc: "pass" })).toBe("verified")
    expect(classifySender({ spf: "gray", dkim: "pass", dmarc: "gray" })).toBe("verified")
    expect(classifySender({ spf: "gray", dkim: "gray", dmarc: "gray" })).toBe("unknown")
    expect(classifySender({ spf: null, dkim: null, dmarc: null })).toBe("unknown")
    expect(classifySender(null)).toBe("unknown")
    expect(classifySender({ spf: "processing_failed", dkim: "unknown", dmarc: "unknown" })).toBe("unknown")
    expect(classifySender({ spf: "pass", dkim: "gray", dmarc: "fail" })).toBe("failed")
    expect(classifySender({ spf: "fail", dkim: "fail", dmarc: "gray" })).toBe("failed")
    expect(classifySender({ spf: "fail", dkim: "gray", dmarc: "gray" })).toBe("unknown")
  })

  it("stores only documented result values", () => {
    expect(normalizeAuthResult(" PASS ")).toBe("pass")
    expect(normalizeAuthResult("unknown")).toBe("unknown")
    expect(normalizeAuthResult("softfail")).toBeNull()
    expect(normalizeAuthResult(undefined)).toBeNull()
  })
})

describe("ingesting a real email.received delivery", () => {
  it("fetches the full email from the Receiving API and stores subject, text, HTML and auth", async () => {
    const email = receivingApiEmail()
    const { deps, get, fetchRaw, conversations, messages } = setup([email])

    const result = await deliver(deps, realReceivedEvent(email.id))

    expect(result.status).toBe(200)
    expect(get).toHaveBeenCalledWith(email.id, { html_format: "cid" }, expect.anything())
    expect(fetchRaw).not.toHaveBeenCalled()
    expect(conversations[0]).toMatchObject({ subject: "Card not scanning", sender_verified: true })
    expect(messages[0]).toMatchObject({
      subject: "Card not scanning",
      text_body: email.text,
      html_body: email.html,
      message_id: "<CAF1234567@mail.gmail.com>",
      auth_spf: "pass",
      auth_dkim: "pass",
      auth_dmarc: "pass",
      sender_verified: true,
    })
  })

  it("does not treat gray authentication as spoofing, but never links the account", async () => {
    const email = receivingApiEmail({ authentication: { spf: "gray", dkim: "gray", dmarc: "gray" } })
    const { deps, store, users, conversations, messages } = setup([email])
    users.push(makeUser({ email: "jamie@example.com" }))

    await deliver(deps, realReceivedEvent(email.id))

    expect(conversations[0]).toMatchObject({ sender_verified: false, customer_user_id: null })
    expect(messages[0]).toMatchObject({ auth_spf: "gray", auth_dkim: "gray", auth_dmarc: "gray", text_body: email.text })

    const detail = await getConversationDetail(conversations[0].id, store)
    expect(detail.messages[0]).toMatchObject({ verification: "unknown", contentMissing: false })
  })

  it("flags an explicit DMARC failure as failed authentication", async () => {
    const email = receivingApiEmail({ authentication: { spf: "fail", dkim: "fail", dmarc: "fail" } })
    const { deps, store, conversations } = setup([email])

    await deliver(deps, realReceivedEvent(email.id))

    const detail = await getConversationDetail(conversations[0].id, store)
    expect(detail.messages[0].verification).toBe("failed")
    expect(detail.conversation.senderVerified).toBe(false)
  })

  it("handles emails received before Resend added the authentication field", async () => {
    const email = receivingApiEmail({ authentication: null })
    const { deps, messages } = setup([email])

    await deliver(deps, realReceivedEvent(email.id))

    expect(messages[0]).toMatchObject({ auth_spf: null, auth_dkim: null, auth_dmarc: null, sender_verified: false })
  })

  it("falls back to the encoded Subject header when the parsed subject is empty", async () => {
    const email = receivingApiEmail({
      subject: "",
      headers: { subject: "=?UTF-8?B?UmVmdW5kIHJlcXVlc3Qg4oCTIG9yZGVyIDEyMw==?=" },
    })
    const { deps, fetchRaw, messages, conversations } = setup([email])

    await deliver(deps, realReceivedEvent(email.id))

    expect(fetchRaw).not.toHaveBeenCalled()
    expect(messages[0].subject).toBe("Refund request \u2013 order 123")
    expect(conversations[0].subject).toBe("Refund request \u2013 order 123")
  })

  it("parses the raw MIME message when Resend returns no parsed subject or body", async () => {
    const email = receivingApiEmail({ subject: "", text: "", html: null, headers: {} })
    const { deps, fetchRaw, messages, conversations } = setup([email])

    await deliver(deps, realReceivedEvent(email.id))

    expect(fetchRaw).toHaveBeenCalledWith(email.raw?.download_url, expect.any(AbortSignal))
    expect(messages[0].subject).toBe("Caf\u00e9 voucher question")
    expect(messages[0].text_body.trim()).toBe("Hi, my caf\u00e9 voucher isn't showing in the app.")
    expect(messages[0].html_body).toContain("<p>Hi, my caf\u00e9 voucher")
    expect(conversations[0].subject).toBe("Caf\u00e9 voucher question")
  })

  it("derives plain text from HTML-only emails", async () => {
    const email = receivingApiEmail({ text: "", html: "<div>Where is my <b>refund</b>?</div>" })
    const { deps, messages } = setup([email])

    await deliver(deps, realReceivedEvent(email.id))

    expect(messages[0].text_body).toContain("Where is my refund?")
  })

  it("asks Resend to retry while the email has no readable content yet", async () => {
    const email = receivingApiEmail({ subject: "", text: "", html: null, headers: {}, raw: null })
    const { deps, messages } = setup([email])

    const result = await deliver(deps, realReceivedEvent(email.id), "msg_pending")

    expect(result.status).toBe(503)
    expect(messages).toHaveLength(0)

    Object.assign(email, { subject: "Card not scanning", text: "It works now?" })
    const retry = await deliver(deps, realReceivedEvent(email.id), "msg_pending")

    expect(retry.status).toBe(200)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ subject: "Card not scanning", text_body: "It works now?" })
  })

  it("stores an empty email once the retry window has passed so it can be recovered later", async () => {
    const email = receivingApiEmail({ subject: "", text: "", html: null, headers: {}, raw: null })
    const { deps, messages, conversations } = setup([email], { now: LATER })

    const result = await deliver(deps, realReceivedEvent(email.id))

    expect(result.status).toBe(200)
    expect(messages).toHaveLength(1)
    expect(conversations[0].subject).toBe("(no subject)")
  })
})

describe("recovering incomplete messages", () => {
  function storeIncomplete() {
    const email = receivingApiEmail({
      subject: "",
      text: "",
      html: null,
      headers: {},
      raw: null,
      authentication: { spf: "gray", dkim: "gray", dmarc: "gray" },
      attachments: [
        {
          id: "2a0c9ce0-3112-4728-976e-47ddcd16a318",
          filename: "receipt.pdf",
          content_type: "application/pdf",
          size: 4096,
          content_disposition: "attachment",
          content_id: null,
        },
      ],
    })
    return { email, ...setup([email], { now: LATER }) }
  }

  it("fills in missing content from Resend without duplicating anything", async () => {
    const { email, deps, store, messages, attachments, conversations } = storeIncomplete()
    await deliver(deps, realReceivedEvent(email.id))
    expect(messages[0]).toMatchObject({ subject: "", text_body: "" })
    expect(attachments).toHaveLength(1)

    const before = await getConversationDetail(conversations[0].id, store)
    expect(before.messages[0].contentMissing).toBe(true)

    Object.assign(email, {
      subject: "Receipt for my refund",
      text: "Please see the attached receipt.",
      html: "<p>Please see the attached receipt.</p>",
    })

    const first = await recoverInboundMessage(messages[0].id, { store, resend: deps.resend, fetchRaw: deps.fetchRaw })
    expect(first.updatedFields).toEqual(expect.arrayContaining(["subject", "text_body", "html_body", "conversation.subject"]))

    const second = await recoverInboundMessage(messages[0].id, { store, resend: deps.resend, fetchRaw: deps.fetchRaw })
    expect(second.updatedFields).toEqual([])

    expect(messages).toHaveLength(1)
    expect(attachments).toHaveLength(1)
    expect(conversations).toHaveLength(1)
    expect(conversations[0].subject).toBe("Receipt for my refund")

    const after = await getConversationDetail(conversations[0].id, store)
    expect(after.messages[0]).toMatchObject({ contentMissing: false, text: "Please see the attached receipt." })
  })

  it("never changes the stored sender, even if Resend reports a different From address", async () => {
    const { email, deps, store, messages, conversations } = storeIncomplete()
    await deliver(deps, realReceivedEvent(email.id))

    Object.assign(email, { from: "Attacker <attacker@evil.example>", subject: "Hello", text: "Body" })
    await recoverInboundMessage(messages[0].id, { store, resend: deps.resend, fetchRaw: deps.fetchRaw })

    expect(messages[0].from_email).toBe("jamie@example.com")
    expect(conversations[0].customer_email).toBe("jamie@example.com")
    expect(messages[0].subject).toBe("Hello")
  })

  it("repairs an incomplete message when Resend redelivers the webhook", async () => {
    const { email, deps, messages, attachments } = storeIncomplete()
    await deliver(deps, realReceivedEvent(email.id), "msg_first")

    Object.assign(email, { subject: "Receipt for my refund", text: "Please see the attached receipt." })
    const result = await deliver(deps, realReceivedEvent(email.id), "msg_second")

    expect(result.status).toBe(200)
    expect(messages).toHaveLength(1)
    expect(attachments).toHaveLength(1)
    expect(messages[0]).toMatchObject({ subject: "Receipt for my refund", text_body: "Please see the attached receipt." })
  })

  it("rejects recovery of outbound or unknown messages", async () => {
    const { deps, store } = storeIncomplete()
    await expect(
      recoverInboundMessage("00000000-0000-4000-8000-000000000000", { store, resend: deps.resend }),
    ).rejects.toMatchObject({ status: 404 })
  })
})
