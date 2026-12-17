import { test, describe, before } from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"

process.env.JWT_SECRET = "test-only-admin-guard-secret"
register("./helpers/route-loader-hooks.mjs", import.meta.url)

const { default: jwt } = await import("jsonwebtoken")
const { NextRequest } = await import("next/server.js")
const { dbAccess } = await import("./helpers/supabase-admin-stub.mjs")
const { useLegacyAdmins } = await import("./helpers/legacy-guard-deps.mjs")
useLegacyAdmins()

const SECRET = process.env.JWT_SECRET

const ENDPOINTS = [
  { file: "app/api/admin/carousels/route.ts", path: "/api/admin/carousels", methods: ["GET", "POST"] },
  { file: "app/api/admin/carousels/[id]/route.ts", path: "/api/admin/carousels/test-id", methods: ["GET", "PUT", "DELETE"], dynamic: true },
  { file: "app/api/admin/carousels/restaurants/route.ts", path: "/api/admin/carousels/restaurants", methods: ["GET"] },
  { file: "app/api/admin/new-tags/route.ts", path: "/api/admin/new-tags", methods: ["GET", "POST"] },
  { file: "app/api/admin/new-tags/[id]/route.ts", path: "/api/admin/new-tags/test-id", methods: ["PUT", "DELETE"], dynamic: true },
  { file: "app/api/admin/new-tags/assign/route.ts", path: "/api/admin/new-tags/assign", methods: ["POST", "DELETE"] },
  { file: "app/api/admin/new-tags/bulk-delete/route.ts", path: "/api/admin/new-tags/bulk-delete", methods: ["POST"] },
  { file: "app/api/admin/new-tags/offers/route.ts", path: "/api/admin/new-tags/offers", methods: ["GET"] },
  {
    file: "app/api/admin/restaurants/restaurants-by-owner/route.ts",
    path: "/api/admin/restaurants/restaurants-by-owner",
    methods: ["GET"],
    query: "id=owner-1",
  },
]

const sign = (payload, options = { expiresIn: "1h" }) => jwt.sign(payload, SECRET, options)

const DENIED = [
  { name: "no auth cookie", token: null, status: 401 },
  { name: "malformed token", token: "not-a-jwt", status: 401 },
  { name: "token signed with another secret", token: jwt.sign({ userId: "u1", role: "admin" }, "wrong-secret"), status: 401 },
  { name: "expired admin token", token: sign({ userId: "u1", role: "admin" }, { expiresIn: -10 }), status: 401 },
  { name: "customer (role user)", token: sign({ userId: "u2", role: "user" }), status: 403 },
  { name: "restaurant owner (role restaurant)", token: sign({ userId: "u3", role: "restaurant" }), status: 403 },
  { name: "token without a role", token: sign({ userId: "u4" }), status: 403 },
]

function buildRequest(method, path, token, query = "restaurantId=r1&tagId=t1") {
  const headers = { "content-type": "application/json" }
  if (token) headers.cookie = `auth_token=${token}`
  const hasBody = method !== "GET"
  return new NextRequest(`http://localhost${path}?${query}`, {
    method,
    headers,
    body: hasBody
      ? JSON.stringify({ name: "x", tagId: "t1", offerId: "o1", restaurantIds: ["r1"], ids: ["t1"] })
      : undefined,
  })
}

// Next 15 passes params as a Promise; older handlers read them synchronously. Satisfy both.
const routeContext = () => ({ params: Object.assign(Promise.resolve({ id: "test-id" }), { id: "test-id" }) })

async function call(endpoint, mod, method, token) {
  const request = buildRequest(method, endpoint.path, token, endpoint.query)
  return endpoint.dynamic ? mod[method](request, routeContext()) : mod[method](request)
}

for (const endpoint of ENDPOINTS) {
  describe(`${endpoint.path} (${endpoint.file})`, () => {
    let mod
    before(async () => {
      mod = await import(`../${endpoint.file}`)
    })

    test("exports exactly the expected HTTP methods", () => {
      const exported = Object.keys(mod).filter((k) => /^(GET|POST|PUT|PATCH|DELETE)$/.test(k)).sort()
      assert.deepEqual(exported, [...endpoint.methods].sort())
    })

    for (const method of endpoint.methods) {
      for (const deny of DENIED) {
        test(`${method} rejects ${deny.name} with ${deny.status} and never touches the database`, async () => {
          const before = dbAccess.count
          const res = await call(endpoint, mod, method, deny.token)
          assert.equal(res.status, deny.status)
          const body = await res.json()
          assert.equal(body.success, false)
          assert.equal(dbAccess.count, before, "database was accessed for a denied request")
        })
      }

      test(`${method} lets an administrator through to the handler`, async () => {
        const before = dbAccess.count
        const res = await call(endpoint, mod, method, sign({ userId: "admin-1", role: "admin" }))
        assert.notEqual(res.status, 401)
        assert.notEqual(res.status, 403)
        assert.ok(dbAccess.count > before, "admin request did not reach the handler's database logic")
      })
    }
  })
}

describe("restaurants-by-owner keeps its existing behaviour for administrators", () => {
  const PATH = "/api/admin/restaurants/restaurants-by-owner"
  let mod
  before(async () => {
    mod = await import("../app/api/admin/restaurants/restaurants-by-owner/route.ts")
  })

  test("returns 400 Missing owner ID without querying when id is absent", async () => {
    const before = dbAccess.count
    const res = await mod.GET(buildRequest("GET", PATH, sign({ userId: "admin-1", role: "admin" }), ""))
    assert.equal(res.status, 400)
    assert.deepEqual(await res.json(), { message: "Missing owner ID" })
    assert.equal(dbAccess.count, before)
  })

  test("returns the existing 500 shape when the database fails", async () => {
    const originalError = console.error
    console.error = () => {}
    try {
      const res = await mod.GET(buildRequest("GET", PATH, sign({ userId: "admin-1", role: "admin" }), "id=owner-1"))
      assert.equal(res.status, 500)
      const body = await res.json()
      assert.equal(body.message, "Internal server error")
      assert.equal(typeof body.error, "string")
    } finally {
      console.error = originalError
    }
  })

  test("rejects a token signed with the old hard-coded fallback secret", async () => {
    const before = dbAccess.count
    const legacy = jwt.sign({ userId: "admin-1", role: "admin" }, "your-secret-key", { expiresIn: "1h" })
    const res = await mod.GET(buildRequest("GET", PATH, legacy, "id=owner-1"))
    assert.equal(res.status, 401)
    assert.equal(dbAccess.count, before)
  })
})
