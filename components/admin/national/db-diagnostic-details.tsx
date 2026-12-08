"use client"

import type { DbDiagnostic } from "@/lib/national/automation/db-diagnostics"

const KIND_LABEL: Record<DbDiagnostic["kind"], string> = {
  missing_table: "Missing table",
  missing_column: "Missing column",
  missing_relationship: "Missing relationship",
  missing_function: "Missing function",
  insufficient_permissions: "Insufficient permissions",
  missing_settings: "Missing settings record",
  connection_failure: "Database connection failure",
  unexpected: "Unexpected database error",
}

export function readDiagnostic(body: unknown): DbDiagnostic | undefined {
  const value = (body as { diagnostic?: unknown } | null)?.diagnostic
  if (!value || typeof value !== "object") return undefined
  const d = value as Partial<DbDiagnostic>
  return typeof d.reference === "string" && typeof d.kind === "string" ? (d as DbDiagnostic) : undefined
}

export function DbDiagnosticDetails({ diagnostic }: { diagnostic?: DbDiagnostic }) {
  if (!diagnostic) return null
  const rows: Array<[string, string]> = [
    ["Reference", diagnostic.reference],
    ["Failure", KIND_LABEL[diagnostic.kind] ?? diagnostic.kind],
    ["Database code", diagnostic.db_code ?? "none"],
    ["Database message", diagnostic.db_message ?? "none"],
    ["Table", diagnostic.table],
    ["Route", diagnostic.route],
    ["Supabase project", diagnostic.project_ref],
    ["Environment", diagnostic.environment],
    ["Time", diagnostic.occurred_at],
  ]
  return (
    <details className="mt-2 w-full text-xs text-foreground">
      <summary className="cursor-pointer font-medium">
        Diagnostic reference <span className="font-mono">{diagnostic.reference}</span>
      </summary>
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-all font-mono">{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}
