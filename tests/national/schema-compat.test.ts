import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { createDatabase } from "./support/pg-harness"
import { SETTINGS_COLUMNS } from "@/lib/national/automation/settings"

// Static audit of every National Automation database call against the schema the migrations create.
// It resolves each `.from(table)` chain's select list (including embedded relationships), filter and order
// columns, literal write keys, and each `.rpc(fn, args)` argument set, then checks them against PGlite's
// catalog. Unknown query methods and new dynamic write payloads fail the test so new code cannot slip past.

const ROOTS = ["lib/national/automation", "app/api/admin/national/automation"]
const COLUMN_METHODS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "is", "in", "like", "ilike", "not", "order", "contains"])
const PASSIVE_METHODS = new Set(["limit", "range", "maybeSingle", "single", "returns", "abortSignal", "delete", "then"])
const WRITE_METHODS = new Set(["insert", "update", "upsert"])

/** Write payloads built from spreads or variables; each is exercised against the real schema in schema-runtime.test.ts. */
const DYNAMIC_WRITES = new Set([
  "handlers.ts:national_offer_sources:insert:...input",
  "handlers.ts:national_offer_sources:update:...planned.plan.changes",
  "handlers.ts:national_automation_settings:update:...validation.values",
  "handlers.ts:national_automation_settings:update:...before",
  "manual-protection.ts:national_offers:update:changes",
  "reprocess.ts:national_offer_candidates:update:values",
])

type Schema = {
  columns: Map<string, Set<string>>
  fks: { name: string; src: string; dst: string; srcCol: string }[]
  functions: Map<string, { args: string[]; required: string[] }>
}

export type Issue = { file: string; line: number; message: string }

function listFiles(dir: string): string[] {
  const abs = path.resolve(dir)
  try {
    statSync(abs)
  } catch {
    return []
  }
  return readdirSync(abs).flatMap((name) => {
    const full = path.join(abs, name)
    if (statSync(full).isDirectory()) return listFiles(path.join(dir, name))
    return /\.tsx?$/.test(name) && !name.endsWith(".test.ts") ? [path.join(dir, name)] : []
  })
}

/** Index just past the string literal starting at `i` (quote, apostrophe, or template with nested `${}`). */
function skipString(src: string, i: number): number {
  const quote = src[i]
  let j = i + 1
  while (j < src.length) {
    const ch = src[j]
    if (ch === "\\") j += 2
    else if (ch === quote) return j + 1
    else if (quote === "`" && ch === "$" && src[j + 1] === "{") {
      let depth = 1
      j += 2
      while (j < src.length && depth > 0) {
        if (src[j] === '"' || src[j] === "'" || src[j] === "`") j = skipString(src, j)
        else {
          if (src[j] === "{") depth++
          if (src[j] === "}") depth--
          j++
        }
      }
    } else j++
  }
  return j
}

/** Index of the bracket closing the one at `open`, skipping string contents. */
function matchBracket(src: string, open: number): number {
  const pairs: Record<string, string> = { "(": ")", "{": "}", "[": "]" }
  const stack = [pairs[src[open]]]
  let i = open + 1
  while (i < src.length && stack.length) {
    const ch = src[i]
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(src, i)
      continue
    }
    if (pairs[ch]) stack.push(pairs[ch])
    else if (ch === stack[stack.length - 1]) stack.pop()
    i++
  }
  return i - 1
}

/** Splits on top-level commas, ignoring commas inside brackets and strings. */
function splitTop(text: string): string[] {
  const parts: string[] = []
  let start = 0
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(text, i)
      continue
    }
    if (ch === "(" || ch === "{" || ch === "[") {
      i = matchBracket(text, i) + 1
      continue
    }
    if (ch === ",") {
      parts.push(text.slice(start, i).trim())
      start = i + 1
    }
    i++
  }
  if (text.slice(start).trim()) parts.push(text.slice(start).trim())
  return parts
}

/** Method calls chained from `start`: `.name(args)` repeated, allowing whitespace and newlines between links. */
function readChain(src: string, start: number) {
  const calls: { name: string; args: string; offset: number }[] = []
  let i = start
  for (;;) {
    const m = /^\s*\.\s*([A-Za-z_]\w*)\s*(?:<[^()]*?>)?\s*\(/.exec(src.slice(i))
    if (!m) break
    const open = i + m[0].length - 1
    const close = matchBracket(src, open)
    calls.push({ name: m[1], args: src.slice(open + 1, close), offset: i })
    i = close + 1
  }
  return calls
}

function collectConstants(files: string[]) {
  const constants = new Map<string, string>([["SETTINGS_COLUMNS", SETTINGS_COLUMNS]])
  for (const file of files) {
    const src = readFileSync(file, "utf8")
    for (const m of src.matchAll(/const\s+([A-Z][A-Z0-9_]*)\s*=\s*("([^"]*)"|`([^`$]*)`)/g)) {
      constants.set(m[1], m[3] ?? m[4])
    }
  }
  return constants
}

/** Resolves a string argument: literal, template with constant interpolation, or a constant name. */
function resolveString(expr: string, constants: Map<string, string>): string | null {
  const text = expr.trim()
  if (/^"[^"]*"$/.test(text) || /^'[^']*'$/.test(text)) return text.slice(1, -1)
  if (text.startsWith("`") && text.endsWith("`")) {
    return text.slice(1, -1).replace(/\$\{\s*([^}]+?)\s*\}/g, (_, name: string) => constants.get(name) ?? "VALUE")
  }
  return constants.get(text) ?? null
}

function objectKeys(expr: string): { keys: string[]; dynamic: string[] } | null {
  const text = expr.trim()
  if (!text.startsWith("{")) return null
  const keys: string[] = []
  const dynamic: string[] = []
  for (const entry of splitTop(text.slice(1, matchBracket(text, 0)))) {
    if (entry.startsWith("...")) dynamic.push(entry)
    else {
      const key = /^["']?([A-Za-z_]\w*)["']?\s*(?::|$)/.exec(entry)
      if (key) keys.push(key[1])
    }
  }
  return { keys, dynamic }
}

function checkSelect(schema: Schema, table: string, list: string, report: (msg: string) => void) {
  const cols = schema.columns.get(table)
  if (!cols) return report(`table ${table} does not exist`)
  for (const item of splitTop(list.replace(/\s+/g, " "))) {
    const m = /^(?:([a-z_]\w*):)?([a-z_]\w*|\*)(?:!([a-z_]\w*))?(?:\s*\(([\s\S]*)\))?$/.exec(item.trim())
    if (!m) {
      report(`cannot parse select item "${item}" on ${table}`)
      continue
    }
    const [, , name, hint, inner] = m
    if (inner === undefined) {
      if (name !== "*" && !cols.has(name)) report(`column ${table}.${name} does not exist`)
      continue
    }
    const rels = schema.fks.filter(
      (fk) =>
        ((fk.src === table && fk.dst === name) || (fk.src === name && fk.dst === table)) &&
        (!hint || fk.name === hint || fk.srcCol === hint),
    )
    if (rels.length === 0) report(`no foreign key between ${table} and embedded ${name}`)
    else if (rels.length > 1) report(`ambiguous embed of ${name} from ${table}; add a !hint`)
    checkSelect(schema, name, inner, report)
  }
}

export function auditSource(file: string, src: string, schema: Schema, constants: Map<string, string>) {
  const issues: Issue[] = []
  const dynamicWrites: string[] = []
  const lineOf = (offset: number) => src.slice(0, offset).split("\n").length
  const inventory: string[] = []
  let calls = 0

  for (const m of src.matchAll(/\.\s*from\(\s*"([a-z_]+)"\s*\)/g)) {
    const table = m[1]
    const start = m.index! + m[0].length
    const report = (offset: number) => (message: string) => issues.push({ file, line: lineOf(offset), message })
    calls++
    const cols = schema.columns.get(table)
    if (!cols) {
      report(m.index!)(`table ${table} does not exist`)
      continue
    }
    const chain = readChain(src, start)
    inventory.push(`${path.basename(file)}:${lineOf(m.index!)} | ${table} | ${chain.map((c) => c.name).join(", ")}`)
    for (const call of chain) {
      const r = report(call.offset)
      const args = splitTop(call.args)
      if (call.name === "select") {
        if (!args.length) continue
        const list = resolveString(args[0], constants)
        if (list === null) r(`cannot resolve select list ${args[0]}`)
        else checkSelect(schema, table, list, r)
      } else if (COLUMN_METHODS.has(call.name)) {
        const col = resolveString(args[0] ?? "", constants)
        if (col === null) r(`cannot resolve ${call.name} column ${args[0]}`)
        else if (!cols.has(col)) r(`${call.name} on missing column ${table}.${col}`)
      } else if (call.name === "or") {
        for (const lit of call.args.matchAll(/`[^`]*`|"[^"]*"/g)) {
          for (const term of (resolveString(lit[0], constants) ?? "").split(",")) {
            const col = term.split(".")[0].trim()
            if (col && !cols.has(col)) r(`or on missing column ${table}.${col}`)
          }
        }
      } else if (WRITE_METHODS.has(call.name)) {
        const obj = objectKeys(args[0] ?? "")
        if (!obj) dynamicWrites.push(`${path.basename(file)}:${table}:${call.name}:${args[0]}`)
        else {
          for (const key of obj.keys) if (!cols.has(key)) r(`${call.name} writes missing column ${table}.${key}`)
          for (const spread of obj.dynamic) dynamicWrites.push(`${path.basename(file)}:${table}:${call.name}:${spread}`)
        }
      } else if (!PASSIVE_METHODS.has(call.name)) {
        r(`unaudited query method .${call.name}() on ${table}`)
      }
    }
  }

  for (const m of src.matchAll(/\.\s*rpc\(\s*"([a-z_]+)"/g)) {
    calls++
    const fn = schema.functions.get(m[1])
    const r = (message: string) => issues.push({ file, line: lineOf(m.index!), message })
    if (!fn) {
      r(`function ${m[1]} does not exist`)
      continue
    }
    const open = src.indexOf("(", m.index!)
    const args = splitTop(src.slice(open + 1, matchBracket(src, open)))
    const obj = objectKeys(args[1] ?? "{}")
    inventory.push(`${path.basename(file)}:${lineOf(m.index!)} | rpc ${m[1]} | ${obj?.keys.join(", ") ?? "?"}`)
    if (!obj || obj.dynamic.length) {
      r(`cannot resolve arguments for ${m[1]}`)
      continue
    }
    for (const key of obj.keys) if (!fn.args.includes(key)) r(`${m[1]} has no argument ${key}`)
    for (const key of fn.required) if (!obj.keys.includes(key)) r(`${m[1]} call is missing required argument ${key}`)
  }
  return { issues, dynamicWrites, calls, inventory }
}

let schema: Schema
const files = ROOTS.flatMap(listFiles)
const constants = collectConstants(files)

// Migrations after the shared harness chain; the base events table needs production's columns before 20261213.
const LATER_MIGRATIONS = [
  "20261213120000_national_merchant_pages.sql",
  "20261214120000_national_image_transcriptions.sql",
  "20261215120000_national_merchant_management.sql",
]
const EVENT_COLUMNS_SEED = `alter table public.national_offer_events add column event_type text, add column offer_id text,
  add column user_id text, add column event_key text, add column occurred_at timestamptz not null default now();`

beforeAll(async () => {
  const { pg } = await createDatabase(EVENT_COLUMNS_SEED)
  for (const file of LATER_MIGRATIONS) await pg.exec(readFileSync(`${process.cwd()}/supabase/migrations/${file}`, "utf8"))
  const columns = new Map<string, Set<string>>()
  const colRows = await pg.query<{ table_name: string; column_name: string }>(
    `select table_name, column_name from information_schema.columns where table_schema = 'public'`,
  )
  for (const row of colRows.rows) {
    if (!columns.has(row.table_name)) columns.set(row.table_name, new Set())
    columns.get(row.table_name)!.add(row.column_name)
  }
  const fks = (
    await pg.query<{ name: string; src: string; dst: string; srcCol: string }>(
      `select c.conname as name, c.conrelid::regclass::text as src, c.confrelid::regclass::text as dst, a.attname as "srcCol"
         from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        where c.contype = 'f' and c.connamespace = 'public'::regnamespace`,
    )
  ).rows
  const functions = new Map<string, { args: string[]; required: string[] }>()
  const fnRows = await pg.query<{ proname: string; names: string[] | null; nargs: number; ndefaults: number }>(
    `select proname, proargnames as names, pronargs as nargs, pronargdefaults as ndefaults
       from pg_proc where pronamespace = 'public'::regnamespace`,
  )
  for (const row of fnRows.rows) {
    const args = (row.names ?? []).slice(0, row.nargs)
    functions.set(row.proname, { args, required: args.slice(0, row.nargs - row.ndefaults) })
  }
  schema = { columns, fks, functions }
}, 120_000)

describe("national automation schema compatibility", () => {
  it("finds the automation source files", () => {
    expect(files.some((f) => f.endsWith("handlers.ts"))).toBe(true)
    expect(files.some((f) => f.endsWith("discovery-handlers.ts"))).toBe(true)
  })

  it("every table, column, filter, embed, write key and RPC argument exists in the migrated schema", () => {
    const issues: Issue[] = []
    const dynamicWrites: string[] = []
    const inventory: string[] = []
    let calls = 0
    for (const file of files) {
      const result = auditSource(file, readFileSync(file, "utf8"), schema, constants)
      issues.push(...result.issues)
      dynamicWrites.push(...result.dynamicWrites)
      inventory.push(...result.inventory)
      calls += result.calls
    }
    // Opt-in: NATIONAL_SCHEMA_AUDIT_OUT=/path/file.txt writes the audited call inventory for review.
    if (process.env.NATIONAL_SCHEMA_AUDIT_OUT) {
      writeFileSync(process.env.NATIONAL_SCHEMA_AUDIT_OUT, [...inventory, "", "Dynamic write keys:", ...dynamicWrites].join("\n"))
    }
    expect(issues.map((i) => `${i.file}:${i.line} ${i.message}`)).toEqual([])
    expect(calls).toBeGreaterThanOrEqual(35)
    expect(new Set(dynamicWrites)).toEqual(DYNAMIC_WRITES)
  })

  it("flags the previous overview filter on national_api_usage.created_at", () => {
    const src = `db.from("national_api_usage").select("provider, status").gte("created_at", monthStartIso(now))`
    const { issues } = auditSource("fixture.ts", src, schema, constants)
    expect(issues.map((i) => i.message)).toEqual(["gte on missing column national_api_usage.created_at"])
  })

  it("flags missing columns, bad embeds, unknown methods and wrong RPC arguments", () => {
    const src = [
      `db.from("national_offer_sources").select("id, nope, brand:national_brands(id, name)").order("missing")`,
      `db.from("national_scan_runs").select("id, national_offers(id)").textSearch("x", "y")`,
      `db.from("national_offer_sources").update({ label: "x", bogus: 1 }).eq("id", id)`,
      `db.rpc("national_start_scan_run", { p_trigger: "manual", p_extra: 1 })`,
    ].join("\n")
    const messages = auditSource("fixture.ts", src, schema, constants).issues.map((i) => i.message)
    expect(messages).toEqual(
      expect.arrayContaining([
        "column national_offer_sources.nope does not exist",
        "order on missing column national_offer_sources.missing",
        "no foreign key between national_scan_runs and embedded national_offers",
        "unaudited query method .textSearch() on national_scan_runs",
        "update writes missing column national_offer_sources.bogus",
        "national_start_scan_run has no argument p_extra",
        "national_start_scan_run call is missing required argument p_lease_owner",
      ]),
    )
  })
})
