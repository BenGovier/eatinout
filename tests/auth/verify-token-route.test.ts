import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import jwt from "jsonwebtoken"

const SECRET = "test-jwt-secret"
process.env.JWT_SECRET = SECRET

const state: {
  token: string | undefined
  lookup: { data: unknown; error: unknown } | (() => never)
} = { token: undefined, lookup: { data: null, error: null } }

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "auth_token" && state.token ? { value: state.token } : undefined),
  }),
}))

vi.mock("@/lib/supabase/admin", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "eq"]) chain[m] = () => chain
  chain.maybeSingle = async () => {
    if (typeof state.lookup === "function") return state.lookup()
    return state.lookup
  }
  return { default: { from: () => chain } }
})

const staffState: { result: { ok: boolean; status?: number; code?: string }; calls: number } = {
  result: { ok: true },
  calls: 0,
}

vi.mock("@/lib/admin/guard", () => ({ liveGuardDeps: {} }))
vi.mock("@/lib/admin/session", () => ({
  resolveStaffToken: async () => {
    staffState.calls += 1
    return staffState.result
  },
}))

let POST: (req: Request) => Promise<Response>

beforeAll(async () => {
  ;({ POST } = await import("@/app/api/auth/verify-token/route"))
})

const customerRow = {
  subscription_status: "active",
  is_trialing: false,
  role: "user",
  email: "ada@example.com",
  first_name: "Ada",
  last_name: "Lovelace",
}

async function call() {
  const res = await POST(new Request("http://localhost/api/auth/verify-token", { method: "POST" }))
  return { status: res.status, body: await res.json() }
}

beforeEach(() => {
  state.token = jwt.sign({ userId: "user-1" }, SECRET, { expiresIn: "1h" })
  state.lookup = { data: customerRow, error: null }
  staffState.result = { ok: true }
  staffState.calls = 0
})

describe("verify-token: admin accounts must hold a live staff session", () => {
  const adminRow = { ...customerRow, role: "admin" }

  it("a valid, code-verified staff session is accepted", async () => {
    state.lookup = { data: adminRow, error: null }
    const { status, body } = await call()
    expect(status).toBe(200)
    expect(body.user.role).toBe("admin")
    expect(staffState.calls).toBe(1)
  })

  for (const code of ["sign_in_again", "session_ended", "no_token", "invalid_token"]) {
    it(`a token the admin gate rejects (${code}) is 401, so sign-in shows the form instead of bouncing`, async () => {
      state.lookup = { data: adminRow, error: null }
      staffState.result = { ok: false, status: 401, code }
      const { status, body } = await call()
      expect(status).toBe(401)
      expect(body.success).toBe(false)
    })
  }

  it("suspended or unapproved staff are not reported as signed in", async () => {
    state.lookup = { data: adminRow, error: null }
    staffState.result = { ok: false, status: 403, code: "suspended" }
    expect((await call()).status).toBe(401)
  })

  it("a staff-session lookup outage is 503, not a sign-out", async () => {
    state.lookup = { data: adminRow, error: null }
    staffState.result = { ok: false, status: 503, code: "unavailable" }
    const { status, body } = await call()
    expect(status).toBe(503)
    expect(body.retryable).toBe(true)
  })

  it("customers and restaurants never consult the staff check", async () => {
    await call()
    state.lookup = { data: { ...customerRow, role: "restaurant" }, error: null }
    await call()
    expect(staffState.calls).toBe(0)
  })
})

describe("verify-token: authenticated", () => {
  it("returns 200 with the user's role and subscription", async () => {
    const { status, body } = await call()
    expect(status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.user).toMatchObject({ userId: "user-1", role: "user", subscriptionStatus: "active" })
  })

  it("preserves restaurant and admin roles", async () => {
    for (const role of ["restaurant", "admin"]) {
      state.lookup = { data: { ...customerRow, role }, error: null }
      const { status, body } = await call()
      expect(status).toBe(200)
      expect(body.user.role).toBe(role)
    }
  })
})

describe("verify-token: definitively unauthenticated (401)", () => {
  it("missing cookie", async () => {
    state.token = undefined
    expect((await call()).status).toBe(401)
  })

  it("expired token", async () => {
    state.token = jwt.sign({ userId: "user-1", exp: Math.floor(Date.now() / 1000) - 60 }, SECRET)
    expect((await call()).status).toBe(401)
  })

  it("invalid signature", async () => {
    state.token = jwt.sign({ userId: "user-1" }, "a-different-secret")
    expect((await call()).status).toBe(401)
  })

  it("malformed token", async () => {
    state.token = "not.a.jwt"
    expect((await call()).status).toBe(401)
  })

  it("token without a userId", async () => {
    state.token = jwt.sign({ foo: "bar" }, SECRET)
    expect((await call()).status).toBe(401)
  })

  it("deleted account: successful lookup that returns no row", async () => {
    state.lookup = { data: null, error: null }
    const { status, body } = await call()
    expect(status).toBe(401)
    expect(body.success).toBe(false)
  })
})

describe("verify-token: temporarily unable to verify (503)", () => {
  it("database lookup error is not treated as a deleted account", async () => {
    state.lookup = { data: null, error: { message: "connection reset" } }
    const { status, body } = await call()
    expect(status).toBe(503)
    expect(body).toMatchObject({ success: false, retryable: true })
    expect(body.user).toBeUndefined()
  })

  it("thrown database failure", async () => {
    state.lookup = () => {
      throw new Error("ECONNREFUSED")
    }
    const { status, body } = await call()
    expect(status).toBe(503)
    expect(body.user).toBeUndefined()
  })

  it("invalid credentials are still rejected even while the database is down", async () => {
    state.lookup = { data: null, error: { message: "down" } }
    state.token = jwt.sign({ userId: "user-1" }, "a-different-secret")
    expect((await call()).status).toBe(401)
  })
})
