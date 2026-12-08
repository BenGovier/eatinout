import { afterEach, describe, expect, it, vi } from "vitest"
import {
  buildDbDiagnostic,
  classifyDbError,
  dbFailureStatus,
  sanitiseDbMessage,
  supabaseProjectRef,
} from "@/lib/national/automation/db-diagnostics"
import { isMissingTable } from "@/lib/national/automation/handlers"

describe("classifyDbError", () => {
  it.each([
    ["42P01", 'relation "public.national_scan_runs" does not exist', "missing_table"],
    ["PGRST205", "Could not find the table 'public.national_scan_runs' in the schema cache", "missing_table"],
    ["42703", 'column national_source_scans.extraction_status does not exist', "missing_column"],
    ["PGRST204", "Could not find the 'extraction_status' column of 'national_source_scans' in the schema cache", "missing_column"],
    ["PGRST200", "Could not find a relationship between 'national_source_scans' and 'national_offer_sources' in the schema cache", "missing_relationship"],
    ["42883", "function public.national_approve_candidate(uuid) does not exist", "missing_function"],
    ["PGRST202", "Could not find the function public.national_approve_candidate in the schema cache", "missing_function"],
    ["42501", "permission denied for table national_scan_runs", "insufficient_permissions"],
    ["PGRST301", "JWT expired", "insufficient_permissions"],
    ["PGRST000", "Could not connect with the database", "connection_failure"],
    ["08006", "connection failure", "connection_failure"],
    ["23505", "duplicate key value violates unique constraint", "unexpected"],
  ])("classifies %s as %s", (code, message, kind) => {
    expect(classifyDbError({ code, message })).toBe(kind)
  })

  it("does not treat 'does not exist' or 'schema cache' text as a missing table", () => {
    expect(isMissingTable({ code: "42703", message: "column x does not exist" })).toBe(false)
    expect(isMissingTable({ code: "PGRST200", message: "Could not find a relationship in the schema cache" })).toBe(false)
    expect(isMissingTable({ code: "42883", message: "function f() does not exist" })).toBe(false)
    expect(isMissingTable({ message: "something does not exist in the schema cache" })).toBe(false)
    expect(isMissingTable({ code: "42P01", message: "relation does not exist" })).toBe(true)
    expect(isMissingTable({ code: "PGRST205", message: "Could not find the table" })).toBe(true)
  })

  it("recognises network and credential failures without a code", () => {
    expect(classifyDbError({ message: "TypeError: fetch failed" })).toBe("connection_failure")
    expect(classifyDbError({ name: "AbortError", message: "aborted" })).toBe("connection_failure")
    expect(classifyDbError({ message: "Invalid API key" })).toBe("insufficient_permissions")
    expect(classifyDbError({ message: "something odd" })).toBe("unexpected")
    expect(classifyDbError(null)).toBe("unexpected")
  })

  it("maps kinds to HTTP statuses", () => {
    expect(dbFailureStatus("missing_table")).toBe(503)
    expect(dbFailureStatus("missing_settings")).toBe(503)
    expect(dbFailureStatus("insufficient_permissions")).toBe(500)
    expect(dbFailureStatus("unexpected")).toBe(500)
  })
})

describe("sanitiseDbMessage", () => {
  it("removes tokens, keys, emails and row values", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl"
    const text = sanitiseDbMessage(
      `bad ${jwt} sb_secret_abcdefghijkl Bearer xyz123 owner@example.com Key (email)=(owner@example.com) exists`,
    )!
    expect(text).not.toContain(jwt)
    expect(text).not.toContain("sb_secret_abcdefghijkl")
    expect(text).not.toContain("xyz123")
    expect(text).not.toContain("owner@example.com")
    expect(text).toContain("=([redacted])")
  })

  it("keeps only the first line, redacts quoted values in data errors, and caps length", () => {
    expect(sanitiseDbMessage("first line\nDETAIL: secret row")).toBe("first line")
    expect(sanitiseDbMessage('invalid input syntax for type uuid: "customer-42"')).toBe(
      'invalid input syntax for type uuid: "[redacted]"',
    )
    expect(sanitiseDbMessage("x".repeat(20) + " ".repeat(1) + "y ".repeat(200))!.length).toBeLessThanOrEqual(240)
    expect(sanitiseDbMessage(undefined)).toBeNull()
  })
})

describe("diagnostic context", () => {
  afterEach(() => vi.unstubAllEnvs())

  it("derives only the Supabase project reference from the URL", () => {
    expect(supabaseProjectRef("https://abcdefghijklmnopqrst.supabase.co")).toBe("abcdefghijklmnopqrst")
    expect(supabaseProjectRef("https://db.example.com")).toBe("custom-host:db.example.com")
    expect(supabaseProjectRef("not a url")).toBe("invalid-url")
    expect(supabaseProjectRef(undefined)).toBe("unset")
  })

  it("builds a diagnostic without credentials", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abcdefghijklmnopqrst.supabase.co")
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret-value")
    vi.stubEnv("VERCEL_ENV", "preview")
    const d = buildDbDiagnostic({
      error: { code: "PGRST205", message: "Could not find the table 'public.national_scan_runs' in the schema cache" },
      table: "national_scan_runs",
      route: "GET /api/admin/national/automation/overview",
    })
    expect(d).toMatchObject({
      kind: "missing_table",
      db_code: "PGRST205",
      table: "national_scan_runs",
      project_ref: "abcdefghijklmnopqrst",
      environment: "preview",
    })
    expect(JSON.stringify(d)).not.toContain("service-role-secret-value")
    expect(JSON.stringify(d)).not.toContain("supabase.co")
  })

  it("lets callers override the kind for a missing settings record", () => {
    expect(buildDbDiagnostic({ error: null, kind: "missing_settings", table: "t", route: "r" }).kind).toBe("missing_settings")
  })
})
