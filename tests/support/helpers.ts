import { createHmac } from "node:crypto"
import { Resend } from "resend"
import { vi } from "vitest"
import { getSupportConfig } from "@/lib/support/config"
import type { ResendClient } from "@/lib/support/inbound"

export const WEBHOOK_SECRET = `whsec_${Buffer.from("eatinout-test-webhook-secret-32b").toString("base64")}`
export const INBOUND_ADDRESS = "support@inbound.eatinout.com"

export const TEST_ENV = {
  SUPPORT_INBOX_ENABLED: "true",
  RESEND_API_KEY: "re_test_sending_key",
  RESEND_INBOUND_API_KEY: "re_test_inbound_key",
  RESEND_WEBHOOK_SECRET: WEBHOOK_SECRET,
  SUPPORT_INBOUND_ADDRESS: INBOUND_ADDRESS,
  JWT_SECRET: "test-jwt-secret-for-unit-tests",
  NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
} as const

export function testConfig() {
  return getSupportConfig({ ...TEST_ENV } as unknown as NodeJS.ProcessEnv)
}

/** Signs a payload exactly as Svix (Resend's webhook provider) does. */
export function signWebhook(payload: string, options: { id?: string; timestamp?: number; secret?: string } = {}) {
  const id = options.id ?? `msg_${Math.random().toString(36).slice(2, 12)}`
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000))
  const key = Buffer.from((options.secret ?? WEBHOOK_SECRET).slice("whsec_".length), "base64")
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${payload}`).digest("base64")
  return new Headers({ "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` })
}

export interface FakeReceivedEmail {
  id: string
  from: string
  to?: string[]
  cc?: string[]
  subject?: string
  text?: string
  html?: string | null
  message_id?: string
  headers?: Record<string, string>
  attachments?: Array<{
    id: string
    filename: string
    content_type: string
    size: number
    content_disposition?: string
    content_id?: string | null
  }>
  authentication?: { spf?: string; dkim?: string; dmarc?: string } | null
  received_for?: string[]
  raw?: { download_url: string; expires_at: string } | null
  created_at?: string
}

/** A Resend client whose signature verification is real and whose received-email API is a stub. */
export function createResend(emails: FakeReceivedEmail[] = []) {
  const real = new Resend(TEST_ENV.RESEND_INBOUND_API_KEY)
  const get = vi.fn(async (id: string) => {
    const email = emails.find((e) => e.id === id)
    if (!email) return { data: null, error: { name: "not_found", message: "Not found" } }
    return {
      data: {
        object: "email",
        to: [INBOUND_ADDRESS],
        cc: [],
        bcc: [],
        reply_to: [],
        subject: "",
        text: "",
        html: null,
        headers: {},
        attachments: [],
        created_at: "2026-12-01T09:00:00.000Z",
        authentication: { spf: "pass", dkim: "pass", dmarc: "pass" },
        ...email,
        message_id: email.message_id ?? `<${email.id}@mail.example.com>`,
      },
      error: null,
    }
  })
  const resend = { webhooks: real.webhooks, emails: { receiving: { get } } } as unknown as ResendClient
  return { resend, get, emails }
}

export function receivedEvent(emailId: string, to: string[] = [INBOUND_ADDRESS]) {
  return JSON.stringify({
    type: "email.received",
    created_at: "2026-12-01T09:00:00.000Z",
    data: { email_id: emailId, created_at: "2026-12-01T09:00:00.000Z", to, cc: [], bcc: [] },
  })
}
