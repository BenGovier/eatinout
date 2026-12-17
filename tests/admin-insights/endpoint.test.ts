import jwt from "jsonwebtoken"
import { NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

// Hoisted above the imports: lib/auth-admin reads JWT_SECRET when it is first imported.
vi.hoisted(() => {
  process.env.JWT_SECRET = "test-jwt-secret-for-unit-tests"
})

const supportConfig = vi.hoisted(() => ({ enabled: true }))
vi.mock("@/lib/support/config", () => ({ getSupportConfig: () => supportConfig }))

import { setGuardDepsForTesting } from "@/lib/admin/guard"
import { adminUser, guardDepsFromUsers } from "../helpers/guard-deps"
import { handleInsightsRequest } from "@/lib/admin-insights/handler"

const NOW = new Date("2026-12-07T12:00:00Z")

type Row = Record<string, unknown>
type Tables = Record<string, Row[]>
type Failure = { message: string; code?: string }

/** Minimal read-only stand-in for the Supabase query builder used by the loaders. */
function fakeDb(tables: Tables, options: { fail?: Record<string, Failure>; rpc?: (args: Row) => { data: unknown; error: Failure | null } } = {}) {
  const queries: Array<{ table: string; columns: string }> = []

  function from(table: string) {
    const filters: Array<(row: Row) => boolean> = []
    let columns = ""
    let count = false
    let head = false
    let range: [number, number] | null = null

    const builder = {
      select(cols: string, opts?: { count?: string; head?: boolean }) {
        columns = cols
        count = opts?.count === "exact"
        head = opts?.head === true
        queries.push({ table, columns: cols })
        return builder
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value)
        return builder
      },
      neq(column: string, value: unknown) {
        filters.push((row) => row[column] !== value)
        return builder
      },
      is(column: string, value: unknown) {
        filters.push((row) => (row[column] ?? null) === value)
        return builder
      },
      in(column: string, values: unknown[]) {
        filters.push((row) => values.includes(row[column]))
        return builder
      },
      order() {
        return builder
      },
      range(start: number, end: number) {
        range = [start, end]
        return builder
      },
      then<T>(resolve: (value: unknown) => T, reject?: (reason: unknown) => T) {
        const failure = options.fail?.[table]
        if (failure) return Promise.resolve({ data: null, count: null, error: failure }).then(resolve, reject)
        const keys = columns.split(",").map((key) => key.trim())
        const matched = (tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)))
        const page = range ? matched.slice(range[0], range[1] + 1) : matched
        const data = head ? null : page.map((row) => Object.fromEntries(keys.map((key) => [key, row[key] ?? null])))
        return Promise.resolve({ data, count: count ? matched.length : null, error: null }).then(resolve, reject)
      },
    }
    return builder
  }

  const rpc = vi.fn(async (_name: string, args: Row) => options.rpc?.(args) ?? { data: { total_claims: 0, unique_customers: 0, top_brands: [], top_offers: [] }, error: null })
  return { db: { from, rpc } as unknown as SupabaseClient, queries, rpc }
}

function token(claims: Record<string, unknown>, secret = "test-jwt-secret-for-unit-tests") {
  return jwt.sign(claims, secret, { expiresIn: "1h" })
}

function request(path: string, cookie?: string) {
  const headers = new Headers()
  if (cookie) headers.set("cookie", `auth_token=${cookie}`)
  return new NextRequest(new URL(path, "http://localhost:3000"), { headers })
}

beforeAll(() => setGuardDepsForTesting(guardDepsFromUsers(() => [adminUser("admin-1")])))
afterAll(() => setGuardDepsForTesting(null))

const ADMIN = token({ userId: "admin-1", role: "admin" })

async function call(section: string, options: { query?: string; cookie?: string; db?: SupabaseClient } = {}) {
  const getDb = vi.fn(async () => options.db ?? fakeDb({}).db)
  const response = await handleInsightsRequest(
    request(`/api/admin/insights/${section}${options.query ?? ""}`, "cookie" in options ? options.cookie : ADMIN),
    section,
    { getDb, now: () => NOW },
  )
  return { response, body: await response.json(), getDb }
}

afterEach(() => {
  supportConfig.enabled = true
  vi.restoreAllMocks()
})

describe("admin insights access", () => {
  it("rejects requests without a session before touching the database", async () => {
    const { response, getDb } = await call("customers", { cookie: undefined })
    expect(response.status).toBe(401)
    expect(getDb).not.toHaveBeenCalled()
  })

  it("rejects tokens signed with another secret", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { response, getDb } = await call("customers", { cookie: token({ userId: "x", role: "admin" }, "attacker") })
    expect(response.status).toBe(401)
    expect(getDb).not.toHaveBeenCalled()
  })

  it.each(["user", "restaurant"])("forbids the %s role", async (role) => {
    const { response, body, getDb } = await call("marketplace", { cookie: token({ userId: "x", role }) })
    expect(response.status).toBe(403)
    expect(body.success).toBe(false)
    expect(getDb).not.toHaveBeenCalled()
  })

  it("returns 404 for an unknown section and 400 for an invalid range", async () => {
    expect((await call("revenue")).response.status).toBe(404)
    const invalid = await call("customers", { query: "?range=14" })
    expect(invalid.response.status).toBe(400)
    expect(invalid.getDb).not.toHaveBeenCalled()
  })

  it("never caches responses", async () => {
    const { response } = await call("customers")
    expect(response.headers.get("cache-control")).toContain("no-store")
  })
})

describe("admin insights data", () => {
  it("returns aggregates only, excluding deleted accounts and non-customers", async () => {
    const { db, queries } = fakeDb({
      users: [
        { id: "1", role: "user", is_deleted: false, email: "a@example.com", password: "hash", created_at: "2026-12-05T10:00:00Z", registration_type: "free", subscription_status: "active", is_trialing: false, has_subscribed_before: true },
        { id: "2", role: "user", is_deleted: true, created_at: "2026-12-05T10:00:00Z", subscription_status: "active", is_trialing: false },
        { id: "3", role: "admin", is_deleted: false, created_at: "2026-12-05T10:00:00Z", subscription_status: "active", is_trialing: false },
      ],
    })
    const { response, body } = await call("customers", { db, query: "?range=7" })
    expect(response.status).toBe(200)
    expect(body.period).toMatchObject({ range: "7", startDate: "2026-12-01", endDate: "2026-12-07" })
    expect(body.data.customers).toBe(1)
    expect(body.data.activeMemberships).toBe(1)
    expect(body.data.registrations).toEqual({ current: 1, previous: 0 })
    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain("a@example.com")
    expect(serialized).not.toContain("hash")
    for (const query of queries) expect(query.columns).not.toContain("*")
    expect(queries.find((query) => query.table === "users")?.columns).not.toMatch(/email|password|token/)
  })

  it("handles empty datasets", async () => {
    for (const section of ["customers", "marketplace", "engagement", "national"]) {
      const { response, body } = await call(section)
      expect(response.status).toBe(200)
      expect(body.success).toBe(true)
    }
  })

  it("reports a section error instead of zeros when a query fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { db } = fakeDb({}, { fail: { offers: { message: "timeout" } } })
    const { response, body } = await call("marketplace", { db })
    expect(response.status).toBe(500)
    expect(body).toEqual({ success: false, message: "This section is temporarily unavailable" })
  })

  it("marks national claim stats unavailable without failing the catalogue", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { db, rpc } = fakeDb(
      { national_brands: [{ id: "b1", status: "active" }], national_offers: [{ id: "o1", publication_status: "draft", starts_at: null, ends_at: null }] },
      { rpc: () => ({ data: null, error: { message: "function missing" } }) },
    )
    const { response, body } = await call("national", { db })
    expect(response.status).toBe(200)
    expect(body.data.claimStats).toBeNull()
    expect(body.data.brands.active).toBe(1)
    expect(body.data.offers.drafts).toBe(1)
    expect(rpc).toHaveBeenCalledTimes(2)
    const [current, previous] = rpc.mock.calls.map((args) => args[1])
    expect(previous.p_to).toBe(current.p_from)
  })

  it("compares national claims with the previous period, including a zero previous total", async () => {
    const { db } = fakeDb(
      {},
      {
        rpc: (args) => ({
          data: { total_claims: args.p_from === "2026-11-08T00:00:00.000Z" ? 3 : 0, unique_customers: 2, top_brands: [], top_offers: [] },
          error: null,
        }),
      },
    )
    const { body } = await call("national", { db })
    expect(body.data.claimStats.claims).toEqual({ current: 3, previous: 0 })
  })

  it("counts open, pending and unassigned support conversations", async () => {
    const { db } = fakeDb({
      support_conversations: [
        { id: "1", status: "open", assigned_admin_id: null },
        { id: "2", status: "open", assigned_admin_id: "admin-1" },
        { id: "3", status: "pending", assigned_admin_id: null },
        { id: "4", status: "resolved", assigned_admin_id: null },
      ],
    })
    const { body } = await call("support", { db })
    expect(body.data).toEqual({ configured: true, open: 2, pending: 1, unassigned: 2 })
  })

  it("reports support as not configured when the inbox is disabled or not migrated", async () => {
    supportConfig.enabled = false
    expect((await call("support")).body.data).toEqual({ configured: false })
    supportConfig.enabled = true
    const { db } = fakeDb({}, { fail: { support_conversations: { message: "relation does not exist", code: "42P01" } } })
    expect((await call("support", { db })).body.data).toEqual({ configured: false })
  })
})
