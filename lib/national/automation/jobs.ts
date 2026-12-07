import type { SupabaseClient } from "@supabase/supabase-js"

export type StartRunResult = "started" | "already_running" | "disabled" | "not_configured"
export type ReserveResult =
  | "reserved"
  | "already_reserved"
  | "budget_exceeded"
  | "daily_credit_limit"
  | "monthly_credit_limit"
  | "request_token_limit"
  | "monthly_token_limit"
  | "not_configured"

const LEASE_SECONDS = 300

/** Thin typed wrappers over the service-role database functions; the database enforces the rules. */
export async function startScanRun(db: SupabaseClient, trigger: "manual" | "scheduled", requestedBy: string | null, leaseOwner: string) {
  const { data, error } = await db.rpc("national_start_scan_run", {
    p_trigger: trigger,
    p_requested_by: requestedBy,
    p_lease_owner: leaseOwner,
    p_lease_seconds: LEASE_SECONDS,
  })
  if (error) throw new Error(`national_start_scan_run failed: ${error.message}`)
  const row = (Array.isArray(data) ? data[0] : data) as { result: StartRunResult; scan_run_id: string | null } | null
  if (!row) throw new Error("national_start_scan_run returned no result")
  return { result: row.result, runId: row.scan_run_id }
}

export async function reserveApiBudget(
  db: SupabaseClient,
  input: {
    provider: "firecrawl" | "openai"
    idempotencyKey: string
    estimatedCostPence: number
    estimatedUnits: number
    scanRunId?: string | null
    sourceScanId?: string | null
  },
) {
  const { data, error } = await db.rpc("national_reserve_api_budget", {
    p_provider: input.provider,
    p_idempotency_key: input.idempotencyKey,
    p_estimated_cost_pence: input.estimatedCostPence,
    p_estimated_units: input.estimatedUnits,
    p_scan_run_id: input.scanRunId ?? null,
    p_source_scan_id: input.sourceScanId ?? null,
  })
  if (error) throw new Error(`national_reserve_api_budget failed: ${error.message}`)
  const row = (Array.isArray(data) ? data[0] : data) as { result: ReserveResult; usage_id: string | null } | null
  if (!row) throw new Error("national_reserve_api_budget returned no result")
  const allowed = row.result === "reserved" || row.result === "already_reserved"
  return { allowed, result: row.result, usageId: row.usage_id }
}
