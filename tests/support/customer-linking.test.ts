import { readFileSync } from "node:fs"
import path from "node:path"
import jwt from "jsonwebtoken"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as customerRoute from "@/app/api/admin/support/conversations/[id]/customer/route"
import * as searchRoute from "@/app/api/admin/support/customers/route"
import type { SupportAdmin } from "@/lib/support/auth"
import {
  getCustomerPanel,
  getCustomerSupportHistory,
  linkCustomer,
  searchCustomers,
  unlinkCustomer,
} from "@/lib/support/customers"
import { SupportError } from "@/lib/support/errors"
import {
  LINK_METHODS,
  LINK_NOTE_MAX,
  LINK_NOTE_MIN,
  isIdentityVerified,
  isLinkMethod,
  isMeaningfulNote,
  type LinkMethod,
} from "@/lib/support/linking"
import { setSupportStoreForTesting } from "@/lib/support/store"
import { SQL_LINK_METHODS, SQL_NOTE_PATTERN, createFakeStore, makeUser } from "./fake-store"
import { TEST_ENV } from "./helpers"
import { setGuardDepsForTesting } from "@/lib/admin/guard"
import { guardDepsFromUsers } from "../helpers/guard-deps"

vi.hoisted(() => {
  process.env.JWT_SECRET = "test-jwt-secret-for-unit-tests"
})

const ORIGIN = "http://localhost:3000"
const METHOD = Object.keys(LINK_METHODS)[0] as LinkMethod
const NOTE = "Customer confirmed their account mobile number on a call."

let fake: ReturnType<typeof createFakeStore>
let admin: SupportAdmin

beforeEach(() => {
  for (const [name, value] of Object.entries(TEST_ENV)) vi.stubEnv(name, value)
  fake = createFakeStore()
  setGuardDepsForTesting(guardDepsFromUsers(() => fake.users))
  setSupportStoreForTesting(fake.store)
  const adminUser = makeUser()
  fake.users.push(adminUser)
  admin = { id: adminUser.id, name: "Alex Admin", email: adminUser.email }
})

afterEach(() => {
  setGuardDepsForTesting(null)
  setSupportStoreForTesting(null)
  vi.unstubAllEnvs()
})

function addCustomer(overrides: Parameters<typeof makeUser>[0] = {}) {
  const user = makeUser({ role: "user", email: "jamie@example.com", first_name: "Jamie", last_name: "Diner", ...overrides })
  fake.users.push(user)
  return user
}

async function seed(overrides: { email?: string; userId?: string | null; ref?: string; at?: string } = {}) {
  const { conversation } = await fake.store.createConversation({
    reference_code: overrides.ref ?? "EO-ABC234",
    subject: "Voucher question",
    customer_email: overrides.email ?? "jamie@example.com",
    customer_name: null,
    customer_user_id: overrides.userId ?? null,
    sender_verified: true,
    origin_resend_email_id: null,
    last_message_at: overrides.at ?? "2026-12-01T09:00:00.000Z",
    last_message_preview: "Hello",
  })
  return conversation
}

async function expectError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(SupportError)
  expect(error).toMatchObject({ status, code })
}

describe("candidate matching", () => {
  it("suggests an exact email match without linking it", async () => {
    const customer = addCustomer()
    const conversation = await seed()
    const panel = await getCustomerPanel(conversation.id, fake.store)
    expect(panel.state).toBe("unlinked")
    expect(panel.possibleMatches).toHaveLength(1)
    expect(panel.possibleMatches[0]).toMatchObject({ id: customer.id, reason: "email_match" })
    expect(fake.conversations[0].customer_user_id).toBeNull()
    expect(fake.audit).toHaveLength(0)
  })

  it("matches email case-insensitively and ignores deleted accounts", async () => {
    addCustomer({ email: "Jamie@Example.com" })
    addCustomer({ is_deleted: true })
    const conversation = await seed()
    const panel = await getCustomerPanel(conversation.id, fake.store)
    expect(panel.possibleMatches).toHaveLength(1)
  })

  it("flags duplicate accounts sharing one email", async () => {
    addCustomer()
    addCustomer()
    const conversation = await seed()
    const panel = await getCustomerPanel(conversation.id, fake.store)
    expect(panel.possibleMatches).toHaveLength(2)
    expect(panel.possibleMatches.every((m) => m.reason === "duplicate_email")).toBe(true)
  })

  it("searches by name, email and mobile, ignoring very short queries", async () => {
    const customer = addCustomer({ email: "sam@example.com", first_name: "Sam", last_name: "Patel" })
    fake.profiles.set(customer.id, { mobile: "07700900123" })
    expect((await searchCustomers("s", fake.store)).customers).toEqual([])
    expect((await searchCustomers("sam patel", fake.store)).customers[0]?.id).toBe(customer.id)
    expect((await searchCustomers("0770090", fake.store)).customers[0]?.id).toBe(customer.id)
    expect((await searchCustomers("SAM@EXAMPLE", fake.store)).customers[0]?.id).toBe(customer.id)
  })

  it("reports a linked account that was later deleted without exposing its profile", async () => {
    const customer = addCustomer({ is_deleted: true })
    const conversation = await seed({ userId: customer.id })
    const panel = await getCustomerPanel(conversation.id, fake.store)
    expect(panel.state).toBe("linked_account_deleted")
    expect(panel.customer).toBeNull()
  })
})

describe("manual linking", () => {
  it("links a customer, records who and why, and writes one audit row", async () => {
    const customer = addCustomer({ email: "other@example.com" })
    const conversation = await seed()
    const panel = await linkCustomer(
      conversation.id,
      { userId: customer.id, expectedUserId: null, method: METHOD, note: NOTE },
      admin,
      fake.store,
    )
    expect(panel.state).toBe("linked")
    expect(panel.customer?.id).toBe(customer.id)
    expect(panel.link).toMatchObject({ source: "manual", note: NOTE, linkedBy: { id: admin.id } })
    expect(fake.conversations[0]).toMatchObject({ customer_user_id: customer.id, customer_link_source: "manual", customer_linked_by: admin.id })
    expect(fake.audit).toHaveLength(1)
    expect(fake.audit[0]).toMatchObject({ action: "customer_linked", actor_admin_id: admin.id })
    expect(fake.audit[0].details).toMatchObject({ to: customer.id, from: null, note: NOTE })
  })

  it("requires a reason note and a known method", async () => {
    const customer = addCustomer()
    const conversation = await seed()
    const method = METHOD
    await expectError(linkCustomer(conversation.id, { userId: customer.id, expectedUserId: null, method, note: "short" }, admin, fake.store), 400, "link_note_required")
    await expectError(linkCustomer(conversation.id, { userId: customer.id, expectedUserId: null, method: "guess", note: NOTE }, admin, fake.store), 400, "invalid_link_method")
    await expectError(linkCustomer(conversation.id, { userId: customer.id, method, note: NOTE }, admin, fake.store), 400, "invalid_expected_customer")
    expect(fake.conversations[0].customer_user_id).toBeNull()
    expect(fake.audit).toHaveLength(0)
  })

  it("refuses staff, restaurant and deleted accounts", async () => {
    const conversation = await seed()
    const method = METHOD
    for (const user of [makeUser({ role: "admin" }), makeUser({ role: "restaurant" }), makeUser({ role: "user", is_deleted: true })]) {
      fake.users.push(user)
      await expectError(linkCustomer(conversation.id, { userId: user.id, expectedUserId: null, method, note: NOTE }, admin, fake.store), 400, "invalid_customer")
    }
    expect(fake.audit).toHaveLength(0)
  })

  it("rejects a stale link when another admin changed it first", async () => {
    const first = addCustomer()
    const second = addCustomer({ email: "second@example.com" })
    const conversation = await seed()
    const method = METHOD
    await linkCustomer(conversation.id, { userId: first.id, expectedUserId: null, method, note: NOTE }, admin, fake.store)
    await expectError(
      linkCustomer(conversation.id, { userId: second.id, expectedUserId: null, method, note: NOTE }, admin, fake.store),
      409,
      "link_conflict",
    )
    expect(fake.conversations[0].customer_user_id).toBe(first.id)
    expect(fake.audit).toHaveLength(1)
  })

  it("re-links from one customer to another and records the previous account", async () => {
    const first = addCustomer()
    const second = addCustomer({ email: "second@example.com" })
    const conversation = await seed({ userId: first.id })
    const method = METHOD
    await expectError(linkCustomer(conversation.id, { userId: first.id, expectedUserId: first.id, method, note: NOTE }, admin, fake.store), 409, "already_linked")
    await linkCustomer(conversation.id, { userId: second.id, expectedUserId: first.id, method, note: NOTE }, admin, fake.store)
    expect(fake.audit[0].details).toMatchObject({ to: second.id, from: first.id, previous_source: "auto_verified" })
  })

  it("does not change unread counts or status", async () => {
    const customer = addCustomer()
    const conversation = await seed()
    await fake.store.updateConversation(conversation.id, { unread_count: 3 })
    await linkCustomer(conversation.id, { userId: customer.id, expectedUserId: null, method: METHOD, note: NOTE }, admin, fake.store)
    expect(fake.conversations[0]).toMatchObject({ unread_count: 3, status: "open" })
  })

  it("is unavailable until the migration has run, while the panel still reads", async () => {
    fake.options.linkingMigrated = false
    const customer = addCustomer()
    const conversation = await seed()
    const panel = await getCustomerPanel(conversation.id, fake.store)
    expect(panel.linkingAvailable).toBe(false)
    expect(panel.possibleMatches).toHaveLength(1)
    await expectError(linkCustomer(conversation.id, { userId: customer.id, expectedUserId: null, method: "x", note: NOTE }, admin, fake.store), 409, "customer_linking_unavailable")
  })
})

describe("verified manual links only", () => {
  const VERIFIED_METHODS = ["phone_verified", "account_details_verified", "other_verified"] as const

  it("offers exactly the three verified methods", () => {
    expect(Object.keys(LINK_METHODS).sort()).toEqual([...VERIFIED_METHODS].sort())
    expect(isLinkMethod("context_only")).toBe(false)
  })

  it("rejects context_only without writing a link or an audit row", async () => {
    const customer = addCustomer()
    const conversation = await seed()
    await expectError(
      linkCustomer(conversation.id, { userId: customer.id, expectedUserId: null, method: "context_only", note: NOTE }, admin, fake.store),
      400,
      "invalid_link_method",
    )
    expect(fake.conversations[0].customer_user_id).toBeNull()
    expect(fake.conversations[0].customer_link_source ?? null).toBeNull()
    expect(fake.conversations[0].customer_link_method ?? null).toBeNull()
    expect(fake.audit).toHaveLength(0)
  })

  it.each(VERIFIED_METHODS)("links with %s and marks identity as verified", async (method) => {
    const customer = addCustomer()
    const conversation = await seed()
    const panel = await linkCustomer(conversation.id, { userId: customer.id, expectedUserId: null, method, note: NOTE }, admin, fake.store)
    expect(panel.link).toMatchObject({ source: "manual", method })
    expect(isIdentityVerified("manual", method)).toBe(true)
    expect(fake.audit).toHaveLength(1)
  })

  it("treats auto links and unknown methods as not identity-verified", () => {
    expect(isIdentityVerified("auto_verified", null)).toBe(false)
    expect(isIdentityVerified("manual", "context_only")).toBe(false)
    expect(isIdentityVerified("manual", null)).toBe(false)
  })

  it.each([
    ["too short", "Called them."],
    ["one repeated character", "aaaaaaaaaaaaaaaaaaaaaaaaa"],
    ["digits only", "1234567890 1234567890 12"],
    ["one word repeated", "verified verified verified verified"],
    ["two words", "verified customerconfirmedit"],
    ["whitespace padding", "   ok                       "],
  ])("rejects a link note that is %s", async (_label, note) => {
    const customer = addCustomer()
    const conversation = await seed()
    await expectError(
      linkCustomer(conversation.id, { userId: customer.id, expectedUserId: null, method: METHOD, note }, admin, fake.store),
      400,
      "link_note_required",
    )
    expect(fake.audit).toHaveLength(0)
  })

  it("accepts a short but real explanation", () => {
    expect(isMeaningfulNote("Confirmed mobile on call")).toBe(true)
  })

  it("does not change who replies go to or expose the customer to the sender", async () => {
    const customer = addCustomer({ email: "account-holder@example.com" })
    const conversation = await seed({ email: "sender@example.com" })
    await linkCustomer(conversation.id, { userId: customer.id, expectedUserId: null, method: METHOD, note: NOTE }, admin, fake.store)
    expect(fake.conversations[0].customer_email).toBe("sender@example.com")
    expect(fake.messages).toHaveLength(0)
  })
})

describe("migration agrees with server-side validation", () => {
  const sql = readFileSync(
    path.join(process.cwd(), "supabase/migrations/20261204120000_support_customer_linking.sql"),
    "utf8",
  )
  const executable = sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")

  it("sets a lock timeout immediately after BEGIN", () => {
    expect(executable).toMatch(/^\s*begin;\nSET LOCAL lock_timeout = '5s';\n/)
  })

  it("allows exactly the app's verification methods", () => {
    const match = executable.match(/customer_link_method in \(([^)]*)\)/)
    const methods = match?.[1].match(/'([^']+)'/g)?.map((m) => m.slice(1, -1))
    expect(methods?.sort()).toEqual(Object.keys(LINK_METHODS).sort())
    expect(executable).not.toContain("context_only")
  })

  it("enforces the same note length and word rule", () => {
    expect(executable).toContain(`between ${LINK_NOTE_MIN} and ${LINK_NOTE_MAX}`)
    const sqlPattern = executable.match(/customer_link_note ~ '([^']+)'/)?.[1]
    expect(sqlPattern).toBe("([[:alpha:]]{2,}[^[:alpha:]]+){2}[[:alpha:]]{2,}")
    const asJs = new RegExp(sqlPattern!.replaceAll("[^[:alpha:]]", "\\P{L}").replaceAll("[[:alpha:]]", "\\p{L}"), "u")
    expect(asJs.source).toBe(SQL_NOTE_PATTERN.source)
    expect(SQL_LINK_METHODS).toEqual(Object.keys(LINK_METHODS))
  })
})

describe("unlinking", () => {
  it("clears the link and its metadata and audits the previous account", async () => {
    const customer = addCustomer()
    const conversation = await seed({ userId: customer.id })
    const panel = await unlinkCustomer(conversation.id, { expectedUserId: customer.id, note: NOTE }, admin, fake.store)
    expect(panel.state).toBe("unlinked")
    expect(fake.conversations[0]).toMatchObject({ customer_user_id: null, customer_link_source: null, customer_linked_by: null })
    expect(fake.audit[0]).toMatchObject({ action: "customer_unlinked", details: { from: customer.id, note: NOTE } })
  })

  it("requires a note and refuses to unlink a different account than expected", async () => {
    const customer = addCustomer()
    const other = addCustomer({ email: "other@example.com" })
    const conversation = await seed({ userId: customer.id })
    await expectError(unlinkCustomer(conversation.id, { expectedUserId: customer.id, note: "" }, admin, fake.store), 400, "link_note_required")
    await expectError(unlinkCustomer(conversation.id, { expectedUserId: other.id, note: NOTE }, admin, fake.store), 409, "link_conflict")
    expect(fake.conversations[0].customer_user_id).toBe(customer.id)
    expect(fake.audit).toHaveLength(0)
  })
})

describe("CRM history", () => {
  it("lists other linked conversations newest first, excluding the open one", async () => {
    const customer = addCustomer()
    const current = await seed({ userId: customer.id, ref: "EO-CUR001", at: "2026-12-03T09:00:00.000Z" })
    await seed({ userId: customer.id, ref: "EO-OLD001", at: "2026-11-01T09:00:00.000Z" })
    await seed({ userId: customer.id, ref: "EO-MID001", at: "2026-11-20T09:00:00.000Z" })
    await seed({ email: "someone@example.com", ref: "EO-NOT001" })
    const panel = await getCustomerPanel(current.id, fake.store)
    expect(panel.history.map((h) => h.referenceCode)).toEqual(["EO-MID001", "EO-OLD001"])
  })

  it("separates verified history from unlinked mail sent from the same address", async () => {
    const customer = addCustomer()
    await seed({ userId: customer.id, ref: "EO-LNK001" })
    await seed({ ref: "EO-UNL001" })
    const history = await getCustomerSupportHistory(customer.id, fake.store)
    expect(history.linked.map((h) => h.referenceCode)).toEqual(["EO-LNK001"])
    expect(history.linked[0].linkSource).toBe("auto_verified")
    expect(history.unlinkedSameEmail.map((h) => h.referenceCode)).toEqual(["EO-UNL001"])
  })

  it("returns recent redemptions with a total count", async () => {
    const customer = addCustomer()
    const conversation = await seed({ userId: customer.id })
    for (let i = 0; i < 7; i++) {
      fake.redemptions.push({ user_id: customer.id, id: `r${i}` } as (typeof fake.redemptions)[number])
    }
    const panel = await getCustomerPanel(conversation.id, fake.store)
    expect(panel.redemptions?.total).toBe(7)
    expect(panel.redemptions?.recent).toHaveLength(5)
  })
})

describe("customer API permissions", () => {
  function request(path: string, options: { cookie?: string; method?: string; origin?: string; body?: unknown } = {}) {
    const headers = new Headers({ "content-type": "application/json" })
    if (options.cookie) headers.set("cookie", `auth_token=${options.cookie}`)
    if (options.origin) headers.set("origin", options.origin)
    return new NextRequest(`${ORIGIN}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  }
  const sign = (claims: Record<string, unknown>) => jwt.sign(claims, TEST_ENV.JWT_SECRET, { expiresIn: "1h" })
  const params = (id: string) => ({ params: Promise.resolve({ id }) })

  it("rejects anonymous and non-admin callers without leaking customer data", async () => {
    const customer = addCustomer()
    const conversation = await seed()
    const nonAdmin = sign({ userId: customer.id, role: "user" })

    const anonymous = await customerRoute.GET(request(`/api/admin/support/conversations/${conversation.id}/customer`), params(conversation.id))
    expect(anonymous.status).toBe(401)
    expect(await anonymous.text()).not.toContain("jamie@example.com")

    const asCustomer = await customerRoute.GET(
      request(`/api/admin/support/conversations/${conversation.id}/customer`, { cookie: nonAdmin }),
      params(conversation.id),
    )
    expect(asCustomer.status).toBe(401)
    expect(await asCustomer.text()).not.toContain("jamie@example.com")

    const search = await searchRoute.GET(request("/api/admin/support/customers?q=jamie", { cookie: nonAdmin }))
    expect(search.status).toBe(401)

    // An admin-claim token for an account that is not an admin in the database.
    const forged = sign({ userId: customer.id, role: "admin" })
    const demoted = await searchRoute.GET(request("/api/admin/support/customers?q=jamie", { cookie: forged }))
    expect(demoted.status).toBe(403)
    expect(await demoted.text()).not.toContain("jamie@example.com")
  })

  it("blocks cross-origin link attempts and allows same-origin admins", async () => {
    const customer = addCustomer()
    const conversation = await seed()
    const cookie = sign({ userId: admin.id, role: "admin" })
    const body = { userId: customer.id, expectedUserId: null, method: METHOD, note: NOTE }
    const path = `/api/admin/support/conversations/${conversation.id}/customer`

    const crossOrigin = await customerRoute.POST(request(path, { method: "POST", cookie, origin: "https://evil.example", body }), params(conversation.id))
    expect(crossOrigin.status).toBe(403)
    expect(fake.audit).toHaveLength(0)

    const ok = await customerRoute.POST(request(path, { method: "POST", cookie, origin: ORIGIN, body }), params(conversation.id))
    expect(ok.status).toBe(200)
    expect(fake.conversations[0].customer_user_id).toBe(customer.id)
  })
})
