import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import jwt from "jsonwebtoken"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getJwtSecret, verifyAdminToken } from "@/lib/auth-admin"
import { setGuardDepsForTesting } from "@/lib/admin/guard"
import { adminUser, guardDepsFromUsers } from "../helpers/guard-deps"

const ROOT = join(__dirname, "..", "..")
const OLD_FALLBACK = "your-secret-key"
const REAL_SECRET = "a-real-test-secret-of-sufficient-length"

/** Every route whose JWT secret fallback was removed in Stage 1, plus the admin helper. */
const CHANGED_FILES = [
  // The secret reader moved from lib/auth-admin.ts, which now re-exports it.
  "lib/admin/session.ts",
  "app/api/auth/check-auth/route.ts",
  "app/api/auth/check-session/route.ts",
  "app/api/auth/login/route.ts",
  "app/api/auth/refresh-session/route.ts",
  "app/api/auth/verify-token/route.ts",
  "app/api/delete-account/route.ts",
  "app/api/payment/verify-subscription/route.ts",
  "app/api/restaurant/[id]/route.ts",
  "app/api/restaurant/allredemption/route.ts",
  "app/api/restaurant/dashboard/route.ts",
  "app/api/restaurant/export/route.ts",
  "app/api/restaurant/offers/[id]/assignarea/route.ts",
  "app/api/restaurant/offers/[id]/status/route.ts",
  "app/api/restaurant/offers/restaurant/route.ts",
  "app/api/restaurant/offers/route.ts",
  "app/api/restaurant/route.ts",
  "app/api/restaurants/register/route.ts",
]

/** A literal secret supplied when JWT_SECRET is unset. `|| null` is allowed: callers then fail closed. */
const FALLBACK_PATTERN = /process\.env\.JWT_SECRET\s*(\|\||\?\?)\s*["'`]/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return []
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx|js|mjs)$/.test(name) ? [path] : []
  })
}

function cookieRequest(token?: string) {
  return { cookies: { get: (name: string) => (name === "auth_token" && token ? { value: token } : undefined) } }
}

describe("JWT secret has no fallback", () => {
  it.each(CHANGED_FILES)("%s reads JWT_SECRET without a fallback", (file) => {
    const source = readFileSync(join(ROOT, file), "utf8")
    expect(source).toContain("JWT_SECRET")
    expect(source).not.toMatch(FALLBACK_PATTERN)
    expect(source).not.toContain(OLD_FALLBACK)
  })

  it("no application source anywhere still contains the old fallback secret", () => {
    const offenders = ["app", "lib", "components", "utils"]
      .flatMap((dir) => sourceFiles(join(ROOT, dir)))
      .filter((file) => {
        const source = readFileSync(file, "utf8")
        return source.includes(OLD_FALLBACK) || FALLBACK_PATTERN.test(source)
      })
      .map((file) => file.slice(ROOT.length + 1))
    expect(offenders).toEqual([])
  })

  it("jsonwebtoken refuses to sign or verify with a missing secret, so routes fail closed", () => {
    const token = jwt.sign({ userId: "u1" }, REAL_SECRET)
    expect(() => jwt.sign({ userId: "u1" }, undefined as unknown as string)).toThrow()
    expect(() => jwt.verify(token, undefined as unknown as string)).toThrow()
  })
})

describe("verifyAdminToken", () => {
  const original = process.env.JWT_SECRET

  beforeEach(() => {
    setGuardDepsForTesting(guardDepsFromUsers(() => [adminUser("42"), adminUser("admin-1"), adminUser("a")]))
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    if (original === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = original
    vi.restoreAllMocks()
    setGuardDepsForTesting(null)
  })

  it("fails closed when JWT_SECRET is missing", async () => {
    delete process.env.JWT_SECRET
    const token = jwt.sign({ userId: "admin-1", role: "admin" }, OLD_FALLBACK)
    expect(getJwtSecret()).toBeNull()
    expect(await verifyAdminToken(cookieRequest(token))).toEqual({
      success: false,
      message: "Unauthorized - Authentication unavailable",
    })
  })

  it("fails closed when JWT_SECRET is too short", async () => {
    process.env.JWT_SECRET = "short"
    expect(getJwtSecret()).toBeNull()
    const result = await verifyAdminToken(cookieRequest(jwt.sign({ userId: "a", role: "admin" }, "short")))
    expect(result.success).toBe(false)
  })

  it("rejects a token signed with the old fallback secret", async () => {
    process.env.JWT_SECRET = REAL_SECRET
    const forged = jwt.sign({ userId: "admin-1", role: "admin" }, OLD_FALLBACK)
    expect(await verifyAdminToken(cookieRequest(forged))).toEqual({ success: false, message: "Unauthorized - Invalid token" })
  })

  it("rejects a missing cookie", async () => {
    process.env.JWT_SECRET = REAL_SECRET
    expect(await verifyAdminToken(cookieRequest())).toEqual({ success: false, message: "Unauthorized - No token" })
  })

  it("rejects a valid token for a non-admin user", async () => {
    process.env.JWT_SECRET = REAL_SECRET
    const token = jwt.sign({ userId: "user-1", role: "user" }, REAL_SECRET)
    expect(await verifyAdminToken(cookieRequest(token))).toEqual({ success: false, message: "Unauthorized - Not an admin" })
  })

  it("rejects an admin token without a user id", async () => {
    process.env.JWT_SECRET = REAL_SECRET
    const token = jwt.sign({ role: "admin" }, REAL_SECRET)
    expect(await verifyAdminToken(cookieRequest(token))).toEqual({ success: false, message: "Unauthorized - Invalid token" })
  })

  it("rejects an expired admin token", async () => {
    process.env.JWT_SECRET = REAL_SECRET
    const token = jwt.sign({ userId: "admin-1", role: "admin", exp: Math.floor(Date.now() / 1000) - 60 }, REAL_SECRET)
    expect((await verifyAdminToken(cookieRequest(token))).success).toBe(false)
  })

  it("accepts a valid admin token", async () => {
    process.env.JWT_SECRET = REAL_SECRET
    const token = jwt.sign({ userId: 42, role: "admin" }, REAL_SECRET)
    expect(await verifyAdminToken(cookieRequest(token))).toEqual({ success: true, userId: "42", role: "admin" })
  })
})
