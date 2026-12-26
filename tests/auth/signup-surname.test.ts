import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { SURNAME_INVALID_ERROR, SURNAME_REQUIRED_ERROR, validateSurname } from "@/lib/person-name"

const inserts: Array<{ table: string; payload: Record<string, unknown> }> = []
const passCalls: string[] = []

function builder(table: string) {
  const result = { data: null as unknown, error: null }
  const chain: Record<string, unknown> = {}
  const self = () => chain
  for (const m of ["select", "eq", "neq", "limit", "order", "in", "is", "ilike", "match", "update", "upsert", "delete", "gt", "lt", "gte", "lte"]) {
    chain[m] = vi.fn(self)
  }
  chain.insert = vi.fn((payload: Record<string, unknown>) => {
    inserts.push({ table, payload })
    result.data = { id: "user-1", ...payload }
    return chain
  })
  chain.single = vi.fn(async () => result)
  chain.maybeSingle = vi.fn(async () => result)
  chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject)
  return chain
}

vi.mock("@/lib/supabase/admin", () => ({
  default: { from: vi.fn((table: string) => builder(table)), rpc: vi.fn(async () => ({ data: null, error: null })) },
}))

vi.mock("@/lib/email-verification", () => ({
  VerificationUnavailableError: class extends Error {},
  normalizeEmail: (e: string) => e.trim().toLowerCase(),
  consumeRegistrationPass: vi.fn(async (email: string) => {
    passCalls.push(email)
    return { verifiedAt: "2026-12-26T12:00:00.000Z", passId: "pass-1" }
  }),
  releaseRegistrationPass: vi.fn(async () => undefined),
}))

vi.mock("@/lib/national/merchant-events", () => ({
  VISITOR_COOKIE: "eio_vid",
  recordVerifiedRegistration: vi.fn(async () => undefined),
}))

vi.mock("stripe", () => ({
  default: class {
    customers = { create: vi.fn(async () => ({ id: "cus_test" })) }
    checkout = { sessions: { create: vi.fn(async () => ({ id: "cs_test", url: "https://checkout.test/cs_test" })) } }
    prices = { retrieve: vi.fn(async () => ({ id: "price_test", recurring: { interval: "month" } })) }
    coupons = { retrieve: vi.fn(async () => ({ id: "coupon_test" })) }
  },
}))

process.env.JWT_SECRET = "test-jwt-secret"
process.env.STRIPE_SECRET_KEY = "sk_test_mock"

const base = {
  firstName: "  Ada ",
  email: "ADA@example.com ",
  password: "correct-horse-1",
  confirmPassword: "correct-horse-1",
  zipCode: "BB1 1AA",
  verificationPass: "pass-token",
  acceptedTerms: true,
  marketingEmailConsent: false,
}

function request(path: string, body: Record<string, unknown>) {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

const routes = [
  { name: "free (/api/auth/register-free)", path: "/api/auth/register-free", load: () => import("@/app/api/auth/register-free/route") },
  {
    name: "premium (/api/auth/register)",
    path: "/api/auth/register",
    load: () => import("@/app/api/auth/register/route"),
    extra: { selectedPriceId: "price_test", source: "join" },
  },
]

describe("validateSurname", () => {
  it.each(["Smith", "Smith-Jones", "O'Brien", "O\u2019Brien", "van der Berg", "Núñez", "Müller", "St. John", "Zoë"])(
    "accepts %s",
    (name) => expect(validateSurname(`  ${name}  `)).toEqual({ ok: true, value: name }),
  )

  it.each([undefined, null, "", "   ", "\t\n"])("rejects missing value %j", (value) => {
    expect(validateSurname(value)).toMatchObject({ ok: false, reason: "missing", message: SURNAME_REQUIRED_ERROR })
  })

  it.each(["Smith1", "<script>", "@@", "--", "'.'", "a".repeat(256)])("rejects invalid value %s", (value) => {
    expect(validateSurname(value)).toMatchObject({ ok: false, reason: "invalid", message: SURNAME_INVALID_ERROR })
  })
})

describe.each(routes)("registration route: $name", ({ path, load, extra }) => {
  beforeEach(() => {
    inserts.length = 0
    passCalls.length = 0
  })

  it("persists the trimmed, customer-entered surname to users.last_name", async () => {
    const { POST } = await load()
    const res = await POST(request(path, { ...base, ...extra, lastName: "  Lovelace-O'Brien " }))
    const body = await res.json()
    expect(res.status, JSON.stringify(body)).toBeLessThan(300)
    const userInsert = inserts.find((i) => i.table === "users")
    expect(userInsert?.payload.first_name).toBe("Ada")
    expect(userInsert?.payload.last_name).toBe("Lovelace-O'Brien")
    expect(passCalls).toEqual(["ada@example.com"])
  })

  it("accepts accented surnames unchanged", async () => {
    const { POST } = await load()
    const res = await POST(request(path, { ...base, ...extra, lastName: "Núñez" }))
    expect(res.status).toBeLessThan(300)
    expect(inserts.find((i) => i.table === "users")?.payload.last_name).toBe("Núñez")
  })

  it.each([undefined, "", "   "])("rejects missing surname %j before verification or insert", async (lastName) => {
    const { POST } = await load()
    const res = await POST(request(path, { ...base, ...extra, lastName }))
    expect(res.status).toBe(400)
    expect(inserts).toHaveLength(0)
    expect(passCalls).toHaveLength(0)
  })

  it("rejects an invalid surname with the validation message", async () => {
    const { POST } = await load()
    const res = await POST(request(path, { ...base, ...extra, lastName: "Smith99" }))
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(SURNAME_INVALID_ERROR)
    expect(inserts).toHaveLength(0)
    expect(passCalls).toHaveLength(0)
  })

  it("does not split or copy the first name into the surname", async () => {
    const { POST } = await load()
    await POST(request(path, { ...base, ...extra, firstName: "Mary Ann", lastName: "Smith" }))
    const payload = inserts.find((i) => i.table === "users")?.payload
    expect(payload?.first_name).toBe("Mary Ann")
    expect(payload?.last_name).toBe("Smith")
  })
})
