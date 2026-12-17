import { readFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { PGlite } from "@electric-sql/pglite"
import { NextRequest } from "next/server"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

// Integration tests for candidate approval: real handlers + real migration SQL on an in-memory Postgres.
// Only admin authentication and the Supabase client transport are replaced.

// Staff permission checks are covered by tests/admin-staff; these tests exercise the handlers behind them.
vi.mock("@/lib/admin/with-admin-route", () => ({ withAdminRoute: (handler: unknown) => handler }))
vi.mock("@/lib/auth-admin", () => ({
  verifyAdminToken: vi.fn(async (req: NextRequest) => {
    const role = req.headers.get("x-test-role")
    if (role === "admin") return { success: true, userId: "admin-1" }
    if (role === "user") return { success: false, message: "Unauthorized - Not an admin" }
    return { success: false, message: "Unauthorized" }
  }),
}))

const current: { db: SupabaseLike | null } = { db: null }
vi.mock("@/lib/supabase/admin", () => ({
  default: new Proxy(
    {},
    {
      get(_target, key: string) {
        const db = current.db as unknown as Record<string, unknown>
        const value = db[key]
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(db) : value
      },
    },
  ),
}))

import { handleApproveCandidate, handleRejectCandidate } from "@/lib/national/automation/discovery-handlers"
import { POST as publicationPost } from "@/app/api/admin/national/brands/[id]/offers/[offerId]/publication/route"

// ------------------------------------------------------------------------------- Supabase-style adapter

type Result = { data: unknown; error: { code?: string; message: string } | null }
type Fault = (table: string, op: "select" | "insert" | "update") => boolean

const toParam = (v: unknown) => (v !== null && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : v)

class SupabaseLike {
  fault: Fault | null = null
  constructor(readonly pg: PGlite) {}

  from(table: string) {
    return new Query(this, table)
  }

  async rpc(name: string, params: Record<string, unknown>): Promise<Result> {
    const keys = Object.keys(params)
    const args = keys.map((k, i) => `${k} => $${i + 1}`).join(", ")
    try {
      const { rows, fields } = await this.pg.query<Record<string, unknown>>(
        `select * from public.${name}(${args})`,
        keys.map((k) => toParam(params[k])),
      )
      const scalar = fields.length === 1 && fields[0].name === name
      return { data: scalar ? (rows[0]?.[name] ?? null) : rows, error: null }
    } catch (e) {
      return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } }
    }
  }
}

class Query implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" = "select"
  private columns = "*"
  private returning = false
  private values: Record<string, unknown> = {}
  private filters: { col: string; value: unknown; isNull?: boolean }[] = []
  private single = false

  constructor(
    private readonly db: SupabaseLike,
    private readonly table: string,
  ) {}

  select(columns = "*") {
    this.columns = columns
    if (this.op !== "select") this.returning = true
    return this
  }
  insert(values: Record<string, unknown>) {
    this.op = "insert"
    this.values = values
    return this
  }
  update(values: Record<string, unknown>) {
    this.op = "update"
    this.values = values
    return this
  }
  eq(col: string, value: unknown) {
    this.filters.push({ col, value })
    return this
  }
  is(col: string, value: null) {
    this.filters.push({ col, value, isNull: true })
    return this
  }
  maybeSingle<T = unknown>() {
    this.single = true
    return this as unknown as PromiseLike<{ data: T | null; error: Result["error"] }>
  }

  private async run(): Promise<Result> {
    if (this.db.fault?.(this.table, this.op)) return { data: null, error: { code: "XX000", message: "injected failure" } }
    const params: unknown[] = []
    const p = (v: unknown) => {
      params.push(toParam(v))
      return `$${params.length}`
    }
    const where = this.filters.length
      ? ` where ${this.filters.map((f) => (f.isNull ? `${f.col} is null` : `${f.col}::text = ${p(f.value)}::text`)).join(" and ")}`
      : ""
    let sql: string
    if (this.op === "insert") {
      const cols = Object.keys(this.values)
      sql = `insert into ${this.table} (${cols.join(", ")}) values (${cols.map((c) => p(this.values[c])).join(", ")})`
    } else if (this.op === "update") {
      const sets = Object.keys(this.values).map((c) => `${c} = ${p(this.values[c])}`)
      sql = `update ${this.table} set ${sets.join(", ")}${where}`
    } else {
      sql = `select ${this.columns} from ${this.table}${where}`
    }
    if (this.returning) sql += ` returning ${this.columns}`
    try {
      const { rows } = await this.db.pg.query(sql, params)
      return { data: this.single ? (rows[0] ?? null) : rows, error: null }
    } catch (e) {
      return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } }
    }
  }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, fail?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(ok, fail)
  }
}

// ---------------------------------------------------------------------------------------- database setup

const root = `${process.cwd()}/supabase/migrations`
const STUB = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $$;
  create table public.national_brands (id text primary key, name text not null, status text not null default 'draft',
    logo_url text);
  create table public.national_offers (id text primary key default gen_random_uuid()::text,
    brand_id text not null references national_brands(id), title text not null, deal_label text, description text,
    terms text, starts_at timestamptz, ends_at timestamptz, redemption_method text,
    publication_status text not null default 'draft', offer_image_url text, external_offer_id text,
    created_by text, updated_by text, created_at timestamptz default now(), updated_at timestamptz default now());
  create table public.national_offer_destinations (offer_id text primary key references national_offers(id),
    destination_url text, voucher_code text, tracking_reference text, created_by text, updated_by text,
    updated_at timestamptz default now());
  create table public.national_offer_claims (id uuid primary key default gen_random_uuid(), user_id text, offer_id text);
  create table public.national_admin_audit_logs (id uuid primary key default gen_random_uuid(), actor_user_id text,
    action text, entity_type text, entity_id text, changed_fields text[], before_summary jsonb, after_summary jsonb,
    created_at timestamptz default now());
  create table public.national_offer_events (id uuid primary key default gen_random_uuid());
  insert into national_brands (id, name, status, logo_url) values
    ('b1', 'Brand One', 'active', 'https://cdn.example.com/brand-one/logo.png'),
    ('b2', 'No Logo', 'active', null);
  insert into national_offers (id, brand_id, title, offer_image_url, deal_label, description, terms, starts_at,
    ends_at, redemption_method, publication_status) values
    ('o-manual', 'b1', 'Existing manual offer', 'https://cdn.example.com/brand-one/hero.jpg', '10% off', 'Desc', 'T&Cs',
     '2026-11-01', '2027-06-01', 'link', 'published'),
    ('o-manual-b2', 'b2', 'Brand two manual', 'https://cdn.example.com/brand-two/hero.jpg', null, null, null, null,
     null, null, 'draft');
  insert into national_offer_destinations (offer_id, destination_url) values ('o-manual', 'https://aff.example.com/manual');
`

const S1 = "11111111-1111-1111-1111-111111111111"
const S2 = "22222222-2222-2222-2222-222222222222"
const IMAGE = "https://cdn.example.com/brand-one/hero.jpg"
const H = (seed: string) => seed.repeat(64).slice(0, 64)
let seq = 0
const freshKey = () => (++seq).toString(16).padStart(64, "a")

let pg: PGlite
let db: SupabaseLike

async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  const { rows } = await pg.query<T>(sql, params)
  return rows[0]
}

async function scan(sourceId: string, candidates: { offer_key: string; content_hash: string; title?: string }[]) {
  const owner = `w-${randomUUID()}`
  const run = await one<{ scan_run_id: string }>(`select * from national_start_scan_run('manual', 'admin-1', $1, 300)`, [owner])
  const lease = await one<{ r: string }>(`select national_lease_source($1, $2, $3, 300) as r`, [run.scan_run_id, owner, sourceId])
  expect(lease.r).toBe("leased")
  const s = await one<{ url: string; allowed_host: string; brand_id: string; verified_at: string }>(
    `select url, allowed_host, brand_id, verified_at from national_offer_sources where id = $1`,
    [sourceId],
  )
  const expected = { url: s.url, allowed_host: s.allowed_host, brand_id: s.brand_id, verified_at: new Date(s.verified_at).toISOString() }
  const payload = candidates.map((c) => ({
    offer_key: c.offer_key,
    content_hash: c.content_hash,
    extracted: { title: c.title ?? "20% off everything" },
    evidence: { title: "quote" },
  }))
  await one(
    `select * from national_record_source_extraction($1, $2, $3, $4::jsonb, 'changed', 200, null, null, $5, 'excerpt', 'succeeded', $6::jsonb)`,
    [run.scan_run_id, owner, sourceId, JSON.stringify(expected), H(randomUUID().slice(0, 1)), JSON.stringify(payload)],
  )
  await pg.query(`select national_finish_scan_run($1, $2, 'completed', null)`, [run.scan_run_id, owner])
}

async function candidateFor(offerKey: string) {
  return one<{ id: string; content_hash: string; review_status: string; resulting_offer_id: string | null }>(
    `select id, content_hash, review_status, resulting_offer_id from national_offer_candidates
     where offer_key = $1 order by created_at desc, id desc limit 1`,
    [offerKey],
  )
}

async function newCandidate(sourceId = S1, title?: string) {
  const key = freshKey()
  await scan(sourceId, [{ offer_key: key, content_hash: H("1"), title }])
  return { key, ...(await candidateFor(key)) }
}

const OFFER = {
  title: "20% off everything",
  deal_label: "20% off",
  description: "Twenty percent off the whole menu.",
  terms: "Dine-in only. One per table.",
  starts_at: "2026-12-01T00:00:00Z",
  ends_at: "2027-01-31T00:00:00Z",
  redemption_method: "link" as const,
  offer_image_url: IMAGE,
}

function request(url: string, body: unknown, role: "admin" | "user" | null = "admin") {
  const headers: Record<string, string> = { "content-type": "application/json" }
  if (role) headers["x-test-role"] = role
  return new NextRequest(`http://localhost${url}`, { method: "POST", headers, body: JSON.stringify(body) })
}

async function approve(
  candidate: { id: string; content_hash: string },
  opts: {
    reviewKey?: string
    hash?: string
    offer?: Partial<typeof OFFER> & { offer_image_url?: string | null }
    destination?: Record<string, string | null> | null
    replace?: boolean
    role?: "admin" | "user" | null
  } = {},
) {
  const body = {
    review_key: opts.reviewKey ?? randomUUID(),
    expected_content_hash: opts.hash ?? candidate.content_hash,
    offer: { ...OFFER, ...(opts.offer ?? {}) },
    destination: opts.destination === undefined ? { destination_url: "https://aff.example.com/new" } : opts.destination,
    replace_destination: opts.replace ?? false,
  }
  const res = await handleApproveCandidate(
    request(`/api/admin/national/automation/candidates/${candidate.id}/approve`, body, opts.role === undefined ? "admin" : opts.role),
    candidate.id,
    { getDb: async () => db as never },
  )
  return { status: res.status, body: (await res.json()) as { success: boolean; result?: string; offer_id: string | null; message: string } }
}

async function publish(brandId: string, offerId: string, role: "admin" | "user" | null = "admin") {
  const res = await publicationPost(request(`/api/admin/national/brands/${brandId}/offers/${offerId}/publication`, { action: "publish" }, role), {
    params: Promise.resolve({ id: brandId, offerId }),
  })
  return { status: res.status, body: (await res.json()) as { success: boolean; message: string; readiness?: { ready: boolean } } }
}

async function reject(candidateId: string, role: "admin" | "user" | null = "admin") {
  const res = await handleRejectCandidate(
    request(`/api/admin/national/automation/candidates/${candidateId}/reject`, { review_key: randomUUID() }, role),
    candidateId,
    { getDb: async () => db as never },
  )
  return { status: res.status, body: (await res.json()) as { success: boolean; result?: string } }
}

const offerRow = (id: string) =>
  one<{ publication_status: string; origin: string; title: string; offer_image_url: string | null }>(
    `select publication_status, origin, title, offer_image_url from national_offers where id = $1`,
    [id],
  )
const countOffersForKey = async (key: string) =>
  Number((await one<{ n: number }>(`select count(*)::int as n from national_offers where offer_key = $1`, [key])).n)
const auditFor = (entityId: string) =>
  pg
    .query<{ action: string; actor_user_id: string; after_summary: Record<string, unknown> }>(
      `select action, actor_user_id, after_summary from national_admin_audit_logs where entity_id = $1 order by created_at, id`,
      [entityId],
    )
    .then((r) => r.rows)

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(STUB)
  await pg.exec(readFileSync(`${root}/20261207120000_national_automation_foundations.sql`, "utf8"))
  await pg.exec(readFileSync(`${root}/20261208120000_national_candidate_approval.sql`, "utf8"))
  await pg.exec(`
    update national_automation_settings set manual_scanning_enabled = true, ai_extraction_enabled = true;
    insert into national_offer_sources (id, brand_id, url, allowed_host, source_type, status, permission_verified,
      terms_verified, verified_at, verified_by, created_by, updated_by, scan_frequency_hours) values
      ('${S1}', 'b1', 'https://brandone.example.com/offers', 'brandone.example.com', 'official_page', 'active',
       true, true, now(), 'admin-1', 'admin-1', 'admin-1', 24),
      ('${S2}', 'b2', 'https://brandtwo.example.com/offers', 'brandtwo.example.com', 'official_page', 'active',
       true, true, now(), 'admin-1', 'admin-1', 'admin-1', 24);
  `)
  db = new SupabaseLike(pg)
  current.db = db
}, 120_000)

afterEach(() => {
  db.fault = null
})

// ------------------------------------------------------------------------------------------------ tests

describe("candidate approval", () => {
  it("approves a candidate into a new automation draft", async () => {
    const c = await newCandidate()
    const res = await approve(c)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ success: true, result: "approved" })
    const offer = await offerRow(res.body.offer_id!)
    expect(offer).toMatchObject({ publication_status: "draft", origin: "automation", title: OFFER.title })
    expect((await candidateFor(c.key)).review_status).toBe("approved")
    const dest = await one(`select destination_url from national_offer_destinations where offer_id = $1`, [res.body.offer_id])
    expect(dest).toMatchObject({ destination_url: "https://aff.example.com/new" })
  })

  it("approves and publishes when every readiness requirement is met", async () => {
    const c = await newCandidate()
    const approved = await approve(c)
    expect(approved.body.result).toBe("approved")
    const published = await publish("b1", approved.body.offer_id!)
    expect(published.status).toBe(200)
    expect(published.body).toMatchObject({ success: true, message: "Offer published." })
    expect((await offerRow(approved.body.offer_id!)).publication_status).toBe("published")
  })

  it("refuses publication when readiness requirements are missing, keeping the draft", async () => {
    const c = await newCandidate()
    const approved = await approve(c, { offer: { offer_image_url: null as unknown as string, terms: null as unknown as string } })
    expect(approved.body.result).toBe("approved")
    const published = await publish("b1", approved.body.offer_id!)
    expect(published.status).toBe(422)
    expect(published.body.success).toBe(false)
    expect(published.body.readiness?.ready).toBe(false)
    expect(published.body.message).not.toMatch(/offer image/i)
    expect(published.body.message).toMatch(/Add terms and conditions/)
    expect((await offerRow(approved.body.offer_id!)).publication_status).toBe("draft")

    // Brand without a logo also blocks publication.
    const c2 = await newCandidate(S2)
    const approved2 = await approve(c2, { offer: { offer_image_url: "https://cdn.example.com/brand-two/hero.jpg" } })
    expect(approved2.body.result).toBe("approved")
    const published2 = await publish("b2", approved2.body.offer_id!)
    expect(published2.status).toBe(422)
    expect(published2.body.message).toMatch(/brand logo/)
  })

  it("keeps the approved draft and reports the failure when publication fails after the draft is created", async () => {
    const c = await newCandidate()
    const approved = await approve(c)
    expect(approved.body.result).toBe("approved")
    db.fault = (table, op) => table === "national_offers" && op === "update"
    const published = await publish("b1", approved.body.offer_id!)
    expect(published.status).toBe(500)
    expect(published.body).toMatchObject({ success: false, message: "Failed to change publication status" })
    db.fault = null
    expect((await offerRow(approved.body.offer_id!)).publication_status).toBe("draft")
    const cand = await candidateFor(c.key)
    expect(cand).toMatchObject({ review_status: "approved", resulting_offer_id: approved.body.offer_id })
    const actions = (await auditFor(approved.body.offer_id!)).map((a) => a.action)
    expect(actions).not.toContain("offer.published")
  })

  it("treats a repeated approval with the same review key as already applied", async () => {
    const c = await newCandidate()
    const reviewKey = randomUUID()
    const first = await approve(c, { reviewKey })
    const second = await approve(c, { reviewKey })
    expect(first.body.result).toBe("approved")
    expect(second.status).toBe(200)
    expect(second.body).toMatchObject({ result: "already_applied", offer_id: first.body.offer_id })
    expect(await countOffersForKey(c.key)).toBe(1)

    const third = await approve(c)
    expect(third.body.success).toBe(false)
    expect(await countOffersForKey(c.key)).toBe(1)
  })

  it("lets only one of two concurrent approvals create the offer", async () => {
    const c = await newCandidate()
    const results = await Promise.all([approve(c), approve(c)])
    const outcomes = results.map((r) => r.body.result).sort()
    expect(outcomes).toEqual(["already_reviewed", "approved"])
    expect(await countOffersForKey(c.key)).toBe(1)
    expect((await auditFor(c.id)).filter((a) => a.action === "automation.candidate_approved")).toHaveLength(1)
  })

  it("rejects stale and superseded candidates", async () => {
    const c = await newCandidate()
    const stale = await approve(c, { hash: H("f") })
    expect(stale.status).toBe(409)
    expect(stale.body.result).toBe("stale")

    await scan(S1, [{ offer_key: c.key, content_hash: H("2"), title: "25% off everything" }])
    const superseded = await approve(c)
    expect(superseded.status).toBe(409)
    expect(superseded.body.result).toBe("superseded")
    expect(await countOffersForKey(c.key)).toBe(0)
  })

  it("never changes a manually created offer", async () => {
    // Manual offers can never carry an automation offer key, so no candidate can target one.
    await expect(pg.query(`update national_offers set offer_key = $1 where id = 'o-manual'`, [H("9")])).rejects.toThrow(
      /national_offers_manual_has_no_automation_links/,
    )

    const before = await offerRow("o-manual")
    const c = await newCandidate(S1, "Existing manual offer")
    const res = await approve(c, { offer: { title: "Existing manual offer" } })
    expect(res.body.result).toBe("approved")
    expect(res.body.offer_id).not.toBe("o-manual")
    expect(await offerRow(res.body.offer_id!)).toMatchObject({ origin: "automation", publication_status: "draft" })
    expect(await offerRow("o-manual")).toEqual(before)
    const dest = await one(`select destination_url from national_offer_destinations where offer_id = 'o-manual'`)
    expect(dest).toMatchObject({ destination_url: "https://aff.example.com/manual" })

    // The origin trigger blocks automation writes to manual offers even outside the approval function.
    await expect(
      pg.transaction(async (tx) => {
        await tx.query(`select set_config('national.automation_actor', 'on', true)`)
        await tx.query(`update national_offers set title = 'hijacked' where id = 'o-manual'`)
      }),
    ).rejects.toThrow()
    expect((await offerRow("o-manual")).title).toBe("Existing manual offer")
  })

  it("protects an existing affiliate destination unless replacement is confirmed", async () => {
    const c = await newCandidate()
    const first = await approve(c, { destination: { destination_url: "https://aff.example.com/original" } })
    expect(first.body.result).toBe("approved")

    await scan(S1, [{ offer_key: c.key, content_hash: H("4"), title: "Updated offer" }])
    const next = await candidateFor(c.key)
    const refused = await approve(next, { destination: { destination_url: "https://aff.example.com/other" } })
    expect(refused.status).toBe(409)
    expect(refused.body.result).toBe("destination_protected")
    const kept = await one(`select destination_url from national_offer_destinations where offer_id = $1`, [first.body.offer_id])
    expect(kept).toMatchObject({ destination_url: "https://aff.example.com/original" })
    expect((await candidateFor(c.key)).review_status).toBe("pending")

    const replaced = await approve(next, { destination: { destination_url: "https://aff.example.com/other" }, replace: true })
    expect(replaced.body).toMatchObject({ result: "approved", offer_id: first.body.offer_id })
    const updated = await one(`select destination_url from national_offer_destinations where offer_id = $1`, [first.body.offer_id])
    expect(updated).toMatchObject({ destination_url: "https://aff.example.com/other" })
    expect(await countOffersForKey(c.key)).toBe(1)
  })

  it("refuses unauthenticated and non-admin requests without changing anything", async () => {
    const c = await newCandidate()
    const anon = await approve(c, { role: null })
    expect(anon.status).toBe(401)
    const user = await approve(c, { role: "user" })
    expect(user.status).toBe(403)
    expect((await reject(c.id, null)).status).toBe(401)
    expect((await reject(c.id, "user")).status).toBe(403)
    expect((await candidateFor(c.key)).review_status).toBe("pending")
    expect(await countOffersForKey(c.key)).toBe(0)

    const approved = await approve(c)
    expect((await publish("b1", approved.body.offer_id!, null)).status).toBe(401)
    expect((await publish("b1", approved.body.offer_id!, "user")).status).toBe(403)
    expect((await offerRow(approved.body.offer_id!)).publication_status).toBe("draft")
    expect((await auditFor(c.id)).map((a) => a.actor_user_id)).toEqual(["admin-1", "admin-1"])
    expect(await auditFor(approved.body.offer_id!)).toHaveLength(0)
  })

  it("writes audit records for approval, publication and rejection only when they succeed", async () => {
    const c = await newCandidate()
    await approve(c, { hash: H("e") })
    expect(await auditFor(c.id)).toHaveLength(0)

    const approved = await approve(c)
    // One row is written inside the approval transaction, the other by the route after it commits.
    const approvalAudit = await auditFor(c.id)
    expect(approvalAudit.map((a) => a.action).sort()).toEqual(["automation.candidate_approved", "candidate.approved"])
    expect(approvalAudit.find((a) => a.action === "automation.candidate_approved")).toMatchObject({
      actor_user_id: "admin-1",
      after_summary: { review_status: "approved", offer_id: approved.body.offer_id, offer_created: true },
    })
    expect(approvalAudit.find((a) => a.action === "candidate.approved")?.actor_user_id).toBe("admin-1")

    await publish("b1", approved.body.offer_id!)
    const offerAudit = await auditFor(approved.body.offer_id!)
    expect(offerAudit.map((a) => a.action)).toEqual(["offer.published"])
    expect(offerAudit[0]).toMatchObject({ actor_user_id: "admin-1", after_summary: { publication_status: "published" } })

    const r = await newCandidate()
    const rejected = await reject(r.id)
    expect(rejected.body.result).toBe("rejected")
    expect((await auditFor(r.id)).map((a) => a.action)).toEqual(["automation.candidate_rejected"])
    const again = await reject(r.id)
    expect(again.body.success).toBe(false)
    expect(await auditFor(r.id)).toHaveLength(1)
  })
})
