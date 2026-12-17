import jwt from "jsonwebtoken"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { StaffRow, StaffSessionRow, StaffUserRow } from "@/lib/admin/db"
import { checkPolicy } from "@/lib/admin/guard"
import { hasCapability, hasModuleAccess, presetPermissions, resolvePermissions } from "@/lib/admin/permissions"
import { resolveApiPolicy } from "@/lib/admin/route-policy"
import { type GuardDeps, resolveStaffToken, signStaffToken } from "@/lib/admin/session"

const SECRET = "test-jwt-secret-for-unit-tests"
const NOW = Date.parse("2026-12-13T12:00:00Z")

const user: StaffUserRow = { id: "u1", email: "sam@eatinout.com", role: "admin", is_deleted: false, first_name: "Sam", last_name: "Lee" }
const staff: StaffRow = {
  user_id: "u1",
  role_key: "support_agent",
  permissions: {},
  status: "active",
  is_shared_account: false,
  invited_by: null,
  approved_at: "2026-12-01T00:00:00Z",
  suspended_at: null,
  last_login_at: null,
  created_at: "2026-12-01T00:00:00Z",
}
const session: StaffSessionRow = {
  id: "s1",
  user_id: "u1",
  created_at: "2026-12-13T08:00:00Z",
  expires_at: "2026-12-13T20:00:00Z",
  last_seen_at: "2026-12-13T08:00:00Z",
  revoked_at: null,
  revoked_reason: null,
  user_agent: null,
}

function deps(overrides: Partial<{ user: StaffUserRow | null; staff: StaffRow | null; session: StaffSessionRow | null; ready: boolean }> = {}): GuardDeps {
  const pick = <T>(key: keyof typeof overrides, fallback: T) => (key in overrides ? (overrides[key] as T) : fallback)
  return {
    schemaReady: async () => pick("ready", true),
    getUser: async () => pick("user", user),
    getStaff: async () => pick("staff", staff),
    getSession: async () => pick("session", session),
    now: () => NOW,
  }
}

const staffToken = () => signStaffToken({ userId: "u1", email: user.email, firstName: "Sam", lastName: "Lee", sessionId: "s1" })

beforeEach(() => {
  vi.stubEnv("JWT_SECRET", SECRET)
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe("permissions", () => {
  it("lets overrides narrow or widen a role preset", () => {
    const permissions = resolvePermissions("operations_manager", { modules: { restaurants: "view", support: "manage" } })
    expect(hasModuleAccess(permissions, "restaurants", "view")).toBe(true)
    expect(hasModuleAccess(permissions, "restaurants", "manage")).toBe(false)
    expect(hasModuleAccess(permissions, "support", "manage")).toBe(true)
  })

  it("ignores unknown roles and junk overrides instead of granting access", () => {
    const permissions = resolvePermissions("owner", { modules: { team: "manage", restaurants: "everything" } })
    expect(permissions.isSuperAdmin).toBe(false)
    expect(hasModuleAccess(permissions, "restaurants", "view")).toBe(false)
  })

  it("only the Super Admin preset holds every sensitive capability", () => {
    expect(hasCapability(presetPermissions("super_admin"), "exports")).toBe(true)
    expect(hasCapability(presetPermissions("operations_manager"), "exports")).toBe(false)
  })
})

describe("route policy", () => {
  const identity = (roleKey: Parameters<typeof presetPermissions>[0]) =>
    ({ permissions: presetPermissions(roleKey) }) as Parameters<typeof checkPolicy>[0]

  it("treats unmapped admin APIs as Super Admin only", () => {
    const policy = resolveApiPolicy("GET", "/api/admin/something-new")
    expect(policy).toBeNull()
    expect(checkPolicy(identity("operations_manager"), policy).allowed).toBe(false)
    expect(checkPolicy(identity("super_admin"), policy).allowed).toBe(true)
  })

  it("keeps the team module and role changes for Super Admins", () => {
    expect(checkPolicy(identity("operations_manager"), resolveApiPolicy("GET", "/api/admin/team/staff")).allowed).toBe(false)
    expect(checkPolicy(identity("operations_manager"), resolveApiPolicy("PATCH", "/api/admin/users/abc/role")).allowed).toBe(false)
  })

  it("separates viewing from changing, and gates customer exports", () => {
    const ops = identity("operations_manager")
    expect(checkPolicy(ops, resolveApiPolicy("GET", "/api/admin/users")).allowed).toBe(true)
    expect(checkPolicy(ops, resolveApiPolicy("PUT", "/api/admin/users/abc")).allowed).toBe(false)
    expect(checkPolicy(ops, resolveApiPolicy("GET", "/api/admin/users", new URLSearchParams("export=true"))).allowed).toBe(false)
    expect(checkPolicy(ops, resolveApiPolicy("POST", "/api/admin/restaurants")).allowed).toBe(true)
  })
})

describe("staff token resolution", () => {
  it("accepts an email-code session for an active staff member", async () => {
    const result = await resolveStaffToken(staffToken(), deps())
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.identity).toMatchObject({ mode: "staff", roleKey: "support_agent", sessionId: "s1" })
  })

  it("rejects password-only admin tokens once staff accounts are enabled", async () => {
    const legacy = jwt.sign({ userId: "u1", role: "admin" }, SECRET)
    expect(await resolveStaffToken(legacy, deps())).toMatchObject({ ok: false, code: "sign_in_again", status: 401 })
  })

  it("still accepts legacy admin tokens before the migration runs", async () => {
    const legacy = jwt.sign({ userId: "u1", role: "admin" }, SECRET)
    const result = await resolveStaffToken(legacy, deps({ ready: false }))
    expect(result.ok && result.identity.mode).toBe("legacy")
  })

  it.each([
    ["revoked", { session: { ...session, revoked_at: "2026-12-13T09:00:00Z" } }, "session_ended"],
    ["expired", { session: { ...session, expires_at: "2026-12-13T11:59:00Z" } }, "session_ended"],
    ["someone else's", { session: { ...session, user_id: "u2" } }, "session_ended"],
    ["suspended", { staff: { ...staff, status: "suspended" as const } }, "suspended"],
    ["unapproved", { staff: null }, "not_approved"],
    ["demoted", { user: { ...user, role: "user" } }, "not_admin"],
    ["deleted", { user: { ...user, is_deleted: true } }, "not_admin"],
  ])("rejects a %s session", async (_label, override, code) => {
    expect(await resolveStaffToken(staffToken(), deps(override))).toMatchObject({ ok: false, code })
  })

  it("answers 403 to customers and never reaches the database", async () => {
    const getUser = vi.fn()
    const customer = jwt.sign({ userId: "c1", role: "user" }, SECRET)
    expect(await resolveStaffToken(customer, { ...deps(), getUser })).toMatchObject({
      ok: false,
      status: 403,
      code: "not_admin_token",
    })
    expect(getUser).not.toHaveBeenCalled()
  })

  it("fails closed when the database is unreachable", async () => {
    const broken = { ...deps(), schemaReady: async () => Promise.reject(new Error("down")) }
    expect(await resolveStaffToken(staffToken(), broken)).toMatchObject({ ok: false, code: "unavailable", status: 503 })
  })
})
