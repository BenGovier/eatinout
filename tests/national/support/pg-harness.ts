import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"

// Local database harness: the real migration SQL on an in-memory Postgres, behind a minimal Supabase-style client
// that supports exactly the query-builder calls the national automation code uses.

type Result = { data: unknown; error: { code?: string; message: string } | null; count?: number | null }
export type Fault = (table: string, op: "select" | "insert" | "update") => boolean

const toParam = (v: unknown) => (v !== null && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : v)

type ForeignKey = { name: string; src: string; dst: string; srcCol: string; dstCol: string }
class RelationshipError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** Splits a PostgREST select list on top-level commas, leaving embedded `rel(a, b)` lists intact. */
function splitSelect(columns: string) {
  const parts: string[] = []
  let depth = 0
  let current = ""
  for (const ch of columns) {
    if (ch === "(") depth++
    if (ch === ")") depth--
    if (ch === "," && depth === 0) {
      parts.push(current.trim())
      current = ""
    } else current += ch
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

const SELECT_ITEM = /^(?:([a-z_][a-z0-9_]*):)?([a-z_][a-z0-9_]*|\*)(?:!([a-z_][a-z0-9_]*))?(?:\(([\s\S]*)\))?$/

export class SupabaseLike {
  fault: Fault | null = null
  private fkCache: Promise<ForeignKey[]> | null = null
  constructor(readonly pg: PGlite) {}

  /**
   * Runs one client request as service_role in its own transaction, like a PostgREST request made with the
   * service-role key, so missing table and function grants fail here instead of only in production.
   */
  async run<T>(sql: string, params: unknown[] = []) {
    return this.pg.transaction(async (tx) => {
      await tx.query("set local role service_role")
      return tx.query<T>(sql, params)
    })
  }

  private foreignKeys() {
    this.fkCache ??= this.pg
      .query<ForeignKey>(
        `select c.conname as name, c.conrelid::regclass::text as src, c.confrelid::regclass::text as dst,
                a.attname as "srcCol", b.attname as "dstCol"
           from pg_constraint c
           join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
           join pg_attribute b on b.attrelid = c.confrelid and b.attnum = c.confkey[1]
          where c.contype = 'f' and c.connamespace = 'public'::regnamespace`,
      )
      .then((r) => r.rows)
    return this.fkCache
  }

  /**
   * Translates a PostgREST select list into SQL. Embedded resources resolve through real foreign keys and fail
   * like PostgREST when the relationship is missing (PGRST200) or ambiguous (PGRST201).
   */
  async selectList(table: string, alias: string, columns: string, depth = 0): Promise<string> {
    const out: string[] = []
    for (const [i, item] of splitSelect(columns).entries()) {
      const m = SELECT_ITEM.exec(item)
      if (!m) throw new RelationshipError("PGRST100", `failed to parse select item "${item}"`)
      const [, rename, name, hint, inner] = m
      if (inner === undefined) {
        out.push(name === "*" ? `${alias}.*` : `${alias}.${name}${rename ? ` as ${rename}` : ""}`)
        continue
      }
      const matches = (await this.foreignKeys()).filter(
        (fk) =>
          ((fk.src === table && fk.dst === name) || (fk.src === name && fk.dst === table)) &&
          (!hint || fk.name === hint || fk.srcCol === hint),
      )
      if (matches.length === 0) {
        throw new RelationshipError("PGRST200", `Could not find a relationship between '${table}' and '${name}'`)
      }
      if (matches.length > 1) {
        throw new RelationshipError("PGRST201", `More than one relationship was found for '${table}' and '${name}'`)
      }
      const fk = matches[0]
      const sub = `e${depth}_${i}`
      const list = await this.selectList(name, sub, inner, depth + 1)
      const label = rename ?? name
      out.push(
        fk.src === table
          ? `(select row_to_json(s) from (select ${list} from ${name} ${sub} where ${sub}.${fk.dstCol} = ${alias}.${fk.srcCol}) s) as ${label}`
          : `coalesce((select json_agg(s) from (select ${list} from ${name} ${sub} where ${sub}.${fk.srcCol} = ${alias}.${fk.dstCol}) s), '[]'::json) as ${label}`,
      )
    }
    return out.join(", ")
  }

  from(table: string) {
    return new Query(this, table)
  }

  async rpc(name: string, params: Record<string, unknown>): Promise<Result> {
    const keys = Object.keys(params)
    const args = keys.map((k, i) => `${k} => $${i + 1}`).join(", ")
    try {
      const { rows, fields } = await this.run<Record<string, unknown>>(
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

type Filter = { sql: (p: (v: unknown) => string) => string }

class Query implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" = "select"
  private columns = "*"
  private returning = false
  private wantCount = false
  private headOnly = false
  private values: Record<string, unknown> = {}
  private filters: Filter[] = []
  private orders: string[] = []
  private limitN: number | null = null
  private offsetN: number | null = null
  private oneRow = false
  private strictSingle = false

  constructor(
    private readonly db: SupabaseLike,
    private readonly table: string,
  ) {}

  select(columns = "*", opts?: { count?: string; head?: boolean }) {
    this.columns = columns
    if (opts?.count) this.wantCount = true
    if (opts?.head) this.headOnly = true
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
  private cmp(col: string, op: string, value: unknown) {
    // Timestamps compare as instants (like PostgREST); text comparison would treat "…T…Z" and "… +00" as different.
    const isTimestamp = value instanceof Date || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value))
    this.filters.push({
      sql: (p) => (isTimestamp ? `${col} ${op} ${p(value)}::timestamptz` : `${col}::text ${op} ${p(value)}::text`),
    })
    return this
  }
  eq(col: string, value: unknown) {
    return this.cmp(col, "=", value)
  }
  neq(col: string, value: unknown) {
    return this.cmp(col, "<>", value)
  }
  gte(col: string, value: unknown) {
    this.filters.push({ sql: (p) => `${col} >= ${p(value)}` })
    return this
  }
  lt(col: string, value: unknown) {
    this.filters.push({ sql: (p) => `${col} < ${p(value)}` })
    return this
  }
  lte(col: string, value: unknown) {
    this.filters.push({ sql: (p) => `${col} <= ${p(value)}` })
    return this
  }
  gt(col: string, value: unknown) {
    this.filters.push({ sql: (p) => `${col} > ${p(value)}` })
    return this
  }
  /** PostgREST `not(col, op, value)`; supports the `is null` and `eq` forms. */
  not(col: string, op: string, value: unknown) {
    if (op === "is" && value === null) this.filters.push({ sql: () => `${col} is not null` })
    else if (op === "eq") this.cmp(col, "<>", value)
    else throw new Error(`pg-harness: unsupported not(${op})`)
    return this
  }
  /** PostgREST `or("a.eq.1,b.is.null")`; supports eq, neq and is.null terms. */
  or(expression: string) {
    const terms = expression.split(",").map((term) => {
      const [col, op, ...rest] = term.split(".")
      return { col, op, value: rest.join(".") }
    })
    this.filters.push({
      sql: (p) =>
        `(${terms
          .map(({ col, op, value }) => {
            if (op === "eq") return `${col}::text = ${p(value)}::text`
            if (op === "neq") return `${col}::text <> ${p(value)}::text`
            if (op === "is" && value === "null") return `${col} is null`
            throw new Error(`pg-harness: unsupported or term ${op}`)
          })
          .join(" or ")})`,
    })
    return this
  }
  is(col: string, _value: null) {
    this.filters.push({ sql: () => `${col} is null` })
    return this
  }
  in(col: string, values: unknown[]) {
    this.filters.push({ sql: (p) => `${col}::text = any(${p(values.map(String))}::text[])` })
    return this
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push(`${col} ${opts?.ascending === false ? "desc" : "asc"}`)
    return this
  }
  limit(n: number) {
    this.limitN = n
    return this
  }
  range(from: number, to: number) {
    this.offsetN = from
    this.limitN = to - from + 1
    return this
  }
  maybeSingle<T = unknown>() {
    this.oneRow = true
    return this as unknown as PromiseLike<{ data: T | null; error: Result["error"] }>
  }
  single<T = unknown>() {
    this.oneRow = true
    this.strictSingle = true
    return this as unknown as PromiseLike<{ data: T | null; error: Result["error"] }>
  }

  private async run(): Promise<Result> {
    if (this.db.fault?.(this.table, this.op)) return { data: null, error: { code: "XX000", message: "injected failure" } }
    const params: unknown[] = []
    const p = (v: unknown) => {
      params.push(toParam(v))
      return `$${params.length}`
    }
    try {
      const where = this.filters.length ? ` where ${this.filters.map((f) => f.sql(p)).join(" and ")}` : ""
      let sql: string
      if (this.op === "insert") {
        const cols = Object.keys(this.values)
        sql = `insert into ${this.table} (${cols.join(", ")}) values (${cols.map((c) => p(this.values[c])).join(", ")})`
      } else if (this.op === "update") {
        const sets = Object.keys(this.values).map((c) => `${c} = ${p(this.values[c])}`)
        sql = `update ${this.table} set ${sets.join(", ")}${where}`
      } else {
        sql = `select ${await this.db.selectList(this.table, this.table, this.columns)} from ${this.table}${where}`
        if (this.orders.length) sql += ` order by ${this.orders.join(", ")}`
        if (this.limitN !== null) sql += ` limit ${this.limitN}`
        if (this.offsetN !== null) sql += ` offset ${this.offsetN}`
      }
      if (this.returning) sql += ` returning ${await this.db.selectList(this.table, this.table, this.columns)}`
      const { rows } = await this.db.run(sql, params)
      if (this.strictSingle && rows.length !== 1) {
        return { data: null, error: { code: "PGRST116", message: `expected one row, got ${rows.length}` } }
      }
      let count: number | null = null
      if (this.wantCount) {
        const countParams: unknown[] = []
        const cp = (v: unknown) => {
          countParams.push(toParam(v))
          return `$${countParams.length}`
        }
        const countWhere = this.filters.length ? ` where ${this.filters.map((f) => f.sql(cp)).join(" and ")}` : ""
        const c = await this.db.run<{ n: number }>(`select count(*)::int as n from ${this.table}${countWhere}`, countParams)
        count = c.rows[0].n
      }
      if (this.headOnly) return { data: null, error: null, count }
      return { data: this.oneRow ? (rows[0] ?? null) : rows, error: null, count }
    } catch (e) {
      return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } }
    }
  }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, fail?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(ok, fail)
  }
}

/** Pre-existing production tables the automation migrations depend on, reduced to the columns they use. */
export const BASE_SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  create table public.national_brands (id text primary key, name text not null, slug text, description text,
    status text not null default 'draft', logo_url text, website_url text, affiliate_network text,
    created_at timestamptz default now(), updated_at timestamptz default now());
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
  -- Supabase's default privileges give service_role full access to pre-existing public tables.
  grant usage on schema public to service_role;
  grant all on all tables in schema public to service_role;
`

const MIGRATIONS = [
  "20261207120000_national_automation_foundations.sql",
  "20261208120000_national_candidate_approval.sql",
  "20261209120000_national_offer_automation.sql",
  "20261210120000_national_offer_lifecycle.sql",
  "20261211120000_national_approval_optional_dates.sql",
  "20261212120000_national_official_images.sql",
]

export async function createDatabase(seed: string) {
  const pg = new PGlite()
  await pg.exec(BASE_SCHEMA)
  await pg.exec(seed)
  for (const file of MIGRATIONS) await pg.exec(readFileSync(`${process.cwd()}/supabase/migrations/${file}`, "utf8"))
  return { pg, db: new SupabaseLike(pg) }
}

/** Lazily forwards to the active harness so `vi.mock("@/lib/supabase/admin")` can be declared before setup runs. */
export const harness: { db: SupabaseLike | null } = { db: null }
export const dbProxy = new Proxy(
  {},
  {
    get(_target, key: string) {
      const db = harness.db as unknown as Record<string, unknown>
      const value = db[key]
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(db) : value
    },
  },
)
