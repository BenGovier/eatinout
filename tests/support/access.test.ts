import jwt from "jsonwebtoken"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as attachmentRoute from "@/app/api/admin/support/attachments/[id]/route"
import * as replyRoute from "@/app/api/admin/support/conversations/[id]/reply/route"
import * as listRoute from "@/app/api/admin/support/conversations/route"
import * as webhookRoute from "@/app/api/webhooks/resend/route"
import { setSupportStoreForTesting } from "@/lib/support/store"
import type { AttachmentRow } from "@/lib/support/types"
import { createFakeStore, makeUser } from "./fake-store"
import { createResend, receivedEvent, signWebhook, TEST_ENV } from "./helpers"
import { setGuardDepsForTesting } from "@/lib/admin/guard"
import { guardDepsFromUsers } from "../helpers/guard-deps"

// Hoisted above the imports: lib/auth-admin reads JWT_SECRET when it is first imported.
vi.hoisted(() => {
  process.env.JWT_SECRET = "test-jwt-secret-for-unit-tests"
})

const sendViaResend = vi.hoisted(() => vi.fn(async () => ({ id: "resend_sent_1" })))
// The sending team's client must never be used to read received mail or attachments.
const getResendClient = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("sending client used for receiving")
  }),
)
vi.mock("@/lib/mail/resend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mail/resend")>()),
  sendViaResend,
  getResendClient,
}))

const inbound = vi.hoisted(() => ({ client: null as unknown }))
const getResendInboundClient = vi.hoisted(() => vi.fn(() => inbound.client))
vi.mock("@/lib/support/resend-inbound", () => ({ getResendInboundClient }))

const ORIGIN = "http://localhost:3000"
const UUID = "3d6f0a2b-1c4e-4f5a-9b8c-7d6e5f4a3b2c"

let fake: ReturnType<typeof createFakeStore>

beforeEach(() => {
  for (const [name, value] of Object.entries(TEST_ENV)) vi.stubEnv(name, value)
  fake = createFakeStore()
  setGuardDepsForTesting(guardDepsFromUsers(() => fake.users))
  setSupportStoreForTesting(fake.store)
  sendViaResend.mockClear()
  getResendClient.mockClear()
  getResendInboundClient.mockClear()
  inbound.client = null
})

afterEach(() => {
  setGuardDepsForTesting(null)
  setSupportStoreForTesting(null)
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function token(claims: Record<string, unknown>, secret: string = TEST_ENV.JWT_SECRET) {
  return jwt.sign(claims, secret, { expiresIn: "1h" })
}

function request(path: string, options: { cookie?: string; method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  const headers = new Headers(options.headers)
  if (options.cookie) headers.set("cookie", `auth_token=${options.cookie}`)
  return new NextRequest(`${ORIGIN}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

function adminToken() {
  const admin = makeUser()
  fake.users.push(admin)
  return { admin, cookie: token({ userId: admin.id, role: "admin" }) }
}

async function seedConversation() {
  const { conversation } = await fake.store.createConversation({
    reference_code: "EO-ABC234",
    subject: "Private customer message",
    customer_email: "jamie@example.com",
    customer_name: null,
    customer_user_id: null,
    sender_verified: true,
    origin_resend_email_id: "email_origin",
    last_message_at: "2026-12-01T09:00:00.000Z",
    last_message_preview: "my card number is...",
  })
  return conversation
}

describe("admin support API access control", () => {
  it("rejects requests without a session", async () => {
    await seedConversation()
    const response = await listRoute.GET(request("/api/admin/support/conversations"))
    expect(response.status).toBe(401)
    const body = await response.text()
    expect(body).not.toContain("jamie@example.com")
    expect(body).not.toContain("Private customer message")
  })

  it("rejects tokens signed with a different secret", async () => {
    const response = await listRoute.GET(
      request("/api/admin/support/conversations", { cookie: token({ userId: "x", role: "admin" }, "attacker-secret") }),
    )
    expect(response.status).toBe(401)
  })

  it("rejects signed-in customers who are not admins", async () => {
    const customer = makeUser({ role: "user" })
    fake.users.push(customer)
    const response = await listRoute.GET(
      request("/api/admin/support/conversations", { cookie: token({ userId: customer.id, role: "user" }) }),
    )
    expect(response.status).toBe(401)
  })

  it("rejects an admin token for a user who has since been demoted or deleted", async () => {
    const demoted = makeUser({ role: "user" })
    const deleted = makeUser({ is_deleted: true })
    fake.users.push(demoted, deleted)

    for (const user of [demoted, deleted]) {
      const response = await listRoute.GET(
        request("/api/admin/support/conversations", { cookie: token({ userId: user.id, role: "admin" }) }),
      )
      expect(response.status).toBe(403)
    }
  })

  it("does not reveal configuration to anonymous callers when the inbox is disabled", async () => {
    vi.stubEnv("SUPPORT_INBOX_ENABLED", "")
    const response = await listRoute.GET(request("/api/admin/support/conversations"))
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: "unauthorized" })
  })

  it("stays inactive for admins until every setting is configured", async () => {
    vi.stubEnv("SUPPORT_INBOUND_ADDRESS", "")
    const { cookie } = adminToken()
    const response = await listRoute.GET(request("/api/admin/support/conversations", { cookie }))
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: "support_inbox_not_configured", missing: ["SUPPORT_INBOUND_ADDRESS"] })
  })

  it("lists conversations for an authorised admin without caching", async () => {
    await seedConversation()
    const { cookie } = adminToken()
    const response = await listRoute.GET(request("/api/admin/support/conversations", { cookie }))
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("private, no-store")
    expect(JSON.stringify(await response.json())).toContain("jamie@example.com")
  })

  it("refuses attachment downloads without an admin session", async () => {
    const response = await attachmentRoute.GET(request(`/api/admin/support/attachments/${UUID}`), {
      params: Promise.resolve({ id: UUID }),
    })
    expect(response.status).toBe(401)
  })

  it("downloads attachments through the receiving team's client", async () => {
    const conversation = await seedConversation()
    const attachment: AttachmentRow = {
      id: UUID,
      message_id: "8b1c2d3e-4f5a-4b6c-9d7e-0f1a2b3c4d5e",
      conversation_id: conversation.id,
      resend_email_id: "email_in_1",
      resend_attachment_id: "att_1",
      filename: "receipt.pdf",
      content_type: "application/pdf",
      size_bytes: 10,
      content_disposition: "attachment",
      content_id: null,
      is_risky: false,
      created_at: "2026-12-01T09:00:00.000Z",
    }
    fake.attachments.push(attachment)
    const getAttachment = vi.fn(async () => ({ data: { download_url: "https://files.resend.example/att_1" }, error: null }))
    inbound.client = { emails: { receiving: { attachments: { get: getAttachment } } } }
    vi.stubGlobal("fetch", vi.fn(async () => new Response("file-bytes", { headers: { "content-length": "10" } })))

    const { cookie } = adminToken()
    const response = await attachmentRoute.GET(request(`/api/admin/support/attachments/${UUID}`, { cookie }), {
      params: Promise.resolve({ id: UUID }),
    })
    expect(response.status).toBe(200)
    expect(getAttachment).toHaveBeenCalledWith({ emailId: "email_in_1", id: "att_1" })
    expect(getResendClient).not.toHaveBeenCalled()
  })
})

describe("reply endpoint", () => {
  const replyBody = { body: "Hello", clientRequestId: "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d" }

  it("rejects non-admins without sending", async () => {
    const conversation = await seedConversation()
    const response = await replyRoute.POST(
      request(`/api/admin/support/conversations/${conversation.id}/reply`, {
        method: "POST",
        headers: { origin: ORIGIN },
        body: replyBody,
      }),
      { params: Promise.resolve({ id: conversation.id }) },
    )
    expect(response.status).toBe(401)
    expect(sendViaResend).not.toHaveBeenCalled()
  })

  it("rejects cross-site submissions even with a valid admin cookie", async () => {
    const conversation = await seedConversation()
    const { cookie } = adminToken()

    for (const headers of [{ origin: "https://evil.example" }, {} as Record<string, string>]) {
      const response = await replyRoute.POST(
        request(`/api/admin/support/conversations/${conversation.id}/reply`, { method: "POST", cookie, headers, body: replyBody }),
        { params: Promise.resolve({ id: conversation.id }) },
      )
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: "cross_origin_request" })
    }
    expect(sendViaResend).not.toHaveBeenCalled()
  })

  it("sends a same-origin reply from an authorised admin", async () => {
    const conversation = await seedConversation()
    const { cookie, admin } = adminToken()
    const response = await replyRoute.POST(
      request(`/api/admin/support/conversations/${conversation.id}/reply`, {
        method: "POST",
        cookie,
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: replyBody,
      }),
      { params: Promise.resolve({ id: conversation.id }) },
    )
    expect(response.status).toBe(200)
    expect(sendViaResend).toHaveBeenCalledTimes(1)
    expect(fake.messages[0].sent_by_admin_id).toBe(admin.id)
  })
})

describe("webhook endpoint", () => {
  it("is inactive until the inbox is configured", async () => {
    vi.stubEnv("RESEND_WEBHOOK_SECRET", "")
    const response = await webhookRoute.POST(request("/api/webhooks/resend", { method: "POST", body: {} }))
    expect(response.status).toBe(503)
  })

  it("rejects unsigned deliveries", async () => {
    const response = await webhookRoute.POST(
      request("/api/webhooks/resend", { method: "POST", body: { type: "email.received", data: { email_id: "x" } } }),
    )
    expect(response.status).toBe(400)
    expect(fake.events.size).toBe(0)
  })

  it("is inactive when the receiving key is missing, even with everything else set", async () => {
    vi.stubEnv("RESEND_INBOUND_API_KEY", "")
    const response = await webhookRoute.POST(request("/api/webhooks/resend", { method: "POST", body: {} }))
    expect(response.status).toBe(503)
    expect(getResendInboundClient).not.toHaveBeenCalled()
  })

  it("fetches received mail with the receiving team's client, never the sending one", async () => {
    const { resend, get } = createResend([
      { id: "email_in_1", from: "Jamie <jamie@example.com>", subject: "Card not working", text: "Hi" },
    ])
    inbound.client = resend
    const payload = receivedEvent("email_in_1")
    const response = await webhookRoute.POST(
      new NextRequest(`${ORIGIN}/api/webhooks/resend`, { method: "POST", headers: signWebhook(payload), body: payload }),
    )
    expect(response.status).toBe(200)
    expect(get).toHaveBeenCalledTimes(1)
    expect(getResendClient).not.toHaveBeenCalled()
    expect(fake.messages).toHaveLength(1)
  })
})
