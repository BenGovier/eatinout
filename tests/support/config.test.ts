import { describe, expect, it } from "vitest"
import { getSupportConfig } from "@/lib/support/config"
import { SupportNotReadyError } from "@/lib/support/errors"
import { getResendInboundClient } from "@/lib/support/resend-inbound"
import { TEST_ENV } from "./helpers"

function env(overrides: Record<string, string | undefined> = {}) {
  return { ...TEST_ENV, ...overrides } as unknown as NodeJS.ProcessEnv
}

describe("support configuration", () => {
  it("is enabled with separate sending and receiving keys", () => {
    expect(getSupportConfig(env())).toMatchObject({ enabled: true, missing: [] })
  })

  it("stays disabled unless SUPPORT_INBOX_ENABLED is exactly true", () => {
    for (const value of [undefined, "", "1", "TRUE ", "yes"]) {
      expect(getSupportConfig(env({ SUPPORT_INBOX_ENABLED: value })).enabled).toBe(false)
    }
  })

  it("requires RESEND_INBOUND_API_KEY", () => {
    for (const value of [undefined, "", "not-a-resend-key"]) {
      expect(getSupportConfig(env({ RESEND_INBOUND_API_KEY: value }))).toMatchObject({
        enabled: false,
        missing: ["RESEND_INBOUND_API_KEY"],
      })
    }
  })

  it("rejects reusing the sending team's key for receiving", () => {
    const config = getSupportConfig(env({ RESEND_INBOUND_API_KEY: ` ${TEST_ENV.RESEND_API_KEY} ` }))
    expect(config).toMatchObject({ enabled: false, missing: ["RESEND_INBOUND_API_KEY"] })
  })

  it("still requires the sending key, because replies are sent through it", () => {
    expect(getSupportConfig(env({ RESEND_API_KEY: "" }))).toMatchObject({ enabled: false, missing: ["RESEND_API_KEY"] })
  })

  it("never exposes API key values", () => {
    const serialized = JSON.stringify(getSupportConfig(env({ SUPPORT_INBOX_ENABLED: "" })))
    expect(serialized).not.toContain(TEST_ENV.RESEND_API_KEY)
    expect(serialized).not.toContain(TEST_ENV.RESEND_INBOUND_API_KEY)
  })
})

describe("receiving client", () => {
  it("authenticates with RESEND_INBOUND_API_KEY, not RESEND_API_KEY", () => {
    const client = getResendInboundClient(env()) as unknown as { key: string }
    expect(client.key).toBe(TEST_ENV.RESEND_INBOUND_API_KEY)
  })

  it("refuses to build a client without a valid receiving key", () => {
    for (const value of [undefined, "", "sk_live_wrong"]) {
      expect(() => getResendInboundClient(env({ RESEND_INBOUND_API_KEY: value }))).toThrow(SupportNotReadyError)
    }
  })
})
