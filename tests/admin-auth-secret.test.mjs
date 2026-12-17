import { test, describe, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"

const CONFIGURED_SECRET = "test-only-configured-admin-secret"
const LEGACY_FALLBACK_SECRET = "your-secret-key"

process.env.JWT_SECRET = CONFIGURED_SECRET
register("./helpers/route-loader-hooks.mjs", import.meta.url)

const { default: jwt } = await import("jsonwebtoken")
const { NextRequest } = await import("next/server.js")
const { dbAccess } = await import("./helpers/supabase-admin-stub.mjs")
const { useLegacyAdmins } = await import("./helpers/legacy-guard-deps.mjs")
useLegacyAdmins()
const { verifyAdminToken, ADMIN_AUTH_UNAVAILABLE_MESSAGE } = await import("../lib/auth-admin.ts")
const carousels = await import("../app/api/admin/carousels/route.ts")
const bulkDelete = await import("../app/api/admin/new-tags/bulk-delete/route.ts")
const restaurantsByOwner = await import("../app/api/admin/restaurants/restaurants-by-owner/route.ts")

const adminPayload = { userId: "admin-1", role: "admin" }
const requestWith = (token, method = "GET", path = "/api/admin/carousels") =>
  new NextRequest(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { cookie: `auth_token=${token}` } : {}) },
    body: method === "GET" ? undefined : JSON.stringify({ ids: ["t1"] }),
  })

const MISSING_CONFIGURATIONS = [
  { name: "JWT_SECRET unset", apply: () => delete process.env.JWT_SECRET },
  { name: "JWT_SECRET empty", apply: () => (process.env.JWT_SECRET = "") },
  { name: "JWT_SECRET whitespace only", apply: () => (process.env.JWT_SECRET = "   ") },
]

let originalConsoleError
beforeEach(() => {
  originalConsoleError = console.error
  console.error = () => {}
})
afterEach(() => {
  console.error = originalConsoleError
  process.env.JWT_SECRET = CONFIGURED_SECRET
})

for (const config of MISSING_CONFIGURATIONS) {
  describe(`admin authentication fails closed: ${config.name}`, () => {
    test("rejects an admin token signed with the old hard-coded fallback secret", async () => {
      config.apply()
      const token = jwt.sign(adminPayload, LEGACY_FALLBACK_SECRET, { expiresIn: "1h" })
      const result = await verifyAdminToken(requestWith(token))
      assert.equal(result.success, false)
      assert.equal(result.message, ADMIN_AUTH_UNAVAILABLE_MESSAGE)
    })

    test("rejects an admin token signed with the previously configured secret", async () => {
      const token = jwt.sign(adminPayload, CONFIGURED_SECRET, { expiresIn: "1h" })
      config.apply()
      const result = await verifyAdminToken(requestWith(token))
      assert.equal(result.success, false)
      assert.equal(result.message, ADMIN_AUTH_UNAVAILABLE_MESSAGE)
    })

    test("rejects a request with no token", async () => {
      config.apply()
      const result = await verifyAdminToken(requestWith(null))
      assert.equal(result.success, false)
    })

    test("guarded GET and POST routes return 401 without touching the database", async () => {
      config.apply()
      const token = jwt.sign(adminPayload, LEGACY_FALLBACK_SECRET, { expiresIn: "1h" })
      const before = dbAccess.count

      const getRes = await carousels.GET(requestWith(token))
      assert.equal(getRes.status, 401)
      assert.equal((await getRes.json()).success, false)

      const postRes = await bulkDelete.POST(requestWith(token, "POST", "/api/admin/new-tags/bulk-delete"))
      assert.equal(postRes.status, 401)
      assert.equal((await postRes.json()).success, false)

      assert.equal(dbAccess.count, before, "database was accessed while JWT_SECRET was missing")
    })

    test("restaurants-by-owner returns 401 for legacy and configured admin tokens without touching the database", async () => {
      const path = "/api/admin/restaurants/restaurants-by-owner?id=owner-1"
      const legacy = jwt.sign(adminPayload, LEGACY_FALLBACK_SECRET, { expiresIn: "1h" })
      const configured = jwt.sign(adminPayload, CONFIGURED_SECRET, { expiresIn: "1h" })
      config.apply()
      const before = dbAccess.count

      for (const token of [legacy, configured]) {
        const res = await restaurantsByOwner.GET(requestWith(token, "GET", path))
        assert.equal(res.status, 401)
        assert.equal((await res.json()).success, false)
      }

      assert.equal(dbAccess.count, before, "database was accessed while JWT_SECRET was missing")
    })

    test("logs the misconfiguration without revealing a secret", async () => {
      const logged = []
      console.error = (...args) => logged.push(args.join(" "))
      config.apply()
      await verifyAdminToken(requestWith(jwt.sign(adminPayload, LEGACY_FALLBACK_SECRET)))
      assert.ok(logged.some((line) => line.includes("JWT_SECRET is not configured")))
      assert.ok(!logged.some((line) => line.includes(LEGACY_FALLBACK_SECRET) || line.includes(CONFIGURED_SECRET)))
    })
  })
}

describe("admin authentication with JWT_SECRET configured", () => {
  test("accepts an admin token signed with the configured secret", async () => {
    const result = await verifyAdminToken(requestWith(jwt.sign(adminPayload, CONFIGURED_SECRET, { expiresIn: "1h" })))
    assert.equal(result.success, true)
    assert.equal(result.userId, "admin-1")
    assert.equal(result.role, "admin")
  })

  test("rejects an admin token signed with the old hard-coded fallback secret", async () => {
    const result = await verifyAdminToken(requestWith(jwt.sign(adminPayload, LEGACY_FALLBACK_SECRET, { expiresIn: "1h" })))
    assert.equal(result.success, false)
  })

  test("rejects an unsigned (alg none) admin token", async () => {
    const unsigned = jwt.sign(adminPayload, null, { algorithm: "none" })
    const result = await verifyAdminToken(requestWith(unsigned))
    assert.equal(result.success, false)
  })

  test("recovers immediately once the secret is configured again", async () => {
    delete process.env.JWT_SECRET
    const token = jwt.sign(adminPayload, CONFIGURED_SECRET, { expiresIn: "1h" })
    assert.equal((await verifyAdminToken(requestWith(token))).success, false)
    process.env.JWT_SECRET = CONFIGURED_SECRET
    assert.equal((await verifyAdminToken(requestWith(token))).success, true)
  })
})
