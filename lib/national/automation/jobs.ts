import type { SupabaseClient } from "@supabase/supabase-js"

export type StartRunResult = "started" | "already_running" | "disabled" | "not_configured"
export type ReserveResult =
  | "reserved"
  | "already_reserved"
  | "budget_exceeded"
  | "daily_credit_limit"
  | "monthly_credit_limit"
  | "input_token_limit"
  | "output_token_limit"
  | "monthly_token_limit"
  | "not_configured"
  | "master_switch_off"
export type DispatchResult =
  | "authorized"
  | "not_configured"
  | "not_found"
  | "not_reserved"
  | "already_dispatched"
  | "lease_lost"
  | "scanning_disabled"
  | "ai_disabled"
  | "source_not_eligible"
  | "master_switch_off"
export type SettleResult = "ok" | "ok_exceeded_reservation" | "not_reserved" | "not_dispatched" | "dispatched_needs_actual"
export type RecordScanResult = "ok" | "lease_lost"

const LEASE_SECONDS = 300

/**
 * Environment master switch. Automation never contacts an external provider unless this is exactly "true",
 * whatever the database switches say. Both must be on.
 */
export function automationMasterSwitchOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NATIONAL_AUTOMATION_ENABLED === "true"
}

function firstRow<T>(data: unknown, fn: string): T {
  const row = (Array.isArray(data) ? data[0] : data) as T | null | undefined
  if (row == null) throw new Error(`${fn} returned no result`)
  return row
}

/** Thin typed wrappers over the service-role database functions; the database enforces the rules. */
export async function startScanRun(db: SupabaseClient, trigger: "manual" | "scheduled", requestedBy: string | null, leaseOwner: string) {
  if (!automationMasterSwitchOn()) return { result: "disabled" as StartRunResult, runId: null }
  const { data, error } = await db.rpc("national_start_scan_run", {
    p_trigger: trigger,
    p_requested_by: requestedBy,
    p_lease_owner: leaseOwner,
    p_lease_seconds: LEASE_SECONDS,
  })
  if (error) throw new Error(`national_start_scan_run failed: ${error.message}`)
  const row = firstRow<{ result: StartRunResult; scan_run_id: string | null }>(data, "national_start_scan_run")
  return { result: row.result, runId: row.scan_run_id }
}

/** Leases more sources for the run. Empty when the lease is lost, scanning was switched off, or the run cap is used up. */
export async function leaseDueSources(db: SupabaseClient, runId: string, leaseOwner: string, limit: number): Promise<string[]> {
  if (!automationMasterSwitchOn()) return []
  const { data, error } = await db.rpc("national_lease_due_sources", {
    p_run_id: runId,
    p_lease_owner: leaseOwner,
    p_limit: limit,
    p_lease_seconds: LEASE_SECONDS,
  })
  if (error) throw new Error(`national_lease_due_sources failed: ${error.message}`)
  return ((data ?? []) as { leased_source_id: string }[]).map((row) => row.leased_source_id)
}

export type ReserveInput =
  | {
      provider: "firecrawl"
      idempotencyKey: string
      scanRunId: string
      sourceId: string
      /** Conservative maximum for the request. */
      estimatedCostPence: number
      /** Conservative maximum credits for the request. */
      estimatedCredits: number
    }
  | {
      provider: "openai"
      idempotencyKey: string
      scanRunId: string
      sourceId: string
      estimatedCostPence: number
      estimatedInputTokens: number
      /** Must equal the max output tokens the request is sent with. */
      maxOutputTokens: number
    }

/**
 * Reserves the conservative maximum for one request. Only a fresh "reserved" result is allowed to proceed;
 * "already_reserved" means another attempt owns that key and must never trigger a second request.
 */
export async function reserveApiBudget(db: SupabaseClient, input: ReserveInput) {
  if (!automationMasterSwitchOn()) return { allowed: false, result: "master_switch_off" as ReserveResult, usageId: null }
  const isOpenAi = input.provider === "openai"
  const { data, error } = await db.rpc("national_reserve_api_budget", {
    p_provider: input.provider,
    p_idempotency_key: input.idempotencyKey,
    p_estimated_cost_pence: input.estimatedCostPence,
    p_estimated_units: isOpenAi ? input.estimatedInputTokens + input.maxOutputTokens : input.estimatedCredits,
    p_estimated_input_tokens: isOpenAi ? input.estimatedInputTokens : null,
    p_estimated_output_tokens: isOpenAi ? input.maxOutputTokens : null,
    p_scan_run_id: input.scanRunId,
    p_source_id: input.sourceId,
  })
  if (error) throw new Error(`national_reserve_api_budget failed: ${error.message}`)
  const row = firstRow<{ result: ReserveResult; usage_id: string | null }>(data, "national_reserve_api_budget")
  return { allowed: row.result === "reserved", result: row.result, usageId: row.usage_id }
}

/** Call immediately before the external request. Only "authorized" may send it, and only once. */
export async function authorizeApiDispatch(db: SupabaseClient, usageId: string, leaseOwner: string) {
  if (!automationMasterSwitchOn()) return { allowed: false, result: "master_switch_off" as DispatchResult }
  const { data, error } = await db.rpc("national_authorize_api_dispatch", { p_usage_id: usageId, p_lease_owner: leaseOwner })
  if (error) throw new Error(`national_authorize_api_dispatch failed: ${error.message}`)
  const result = firstRow<DispatchResult>(data, "national_authorize_api_dispatch")
  return { allowed: result === "authorized", result }
}

/**
 * Records the provider's actual usage. If the billing outcome of a dispatched request is unknown, do not
 * call this: the reservation stays counted at its estimate until the real charge is committed.
 */
export async function settleApiUsage(
  db: SupabaseClient,
  usageId: string,
  outcome:
    | { kind: "released" }
    | { kind: "committed"; provider: "firecrawl"; costPence: number; credits: number }
    | { kind: "committed"; provider: "openai"; costPence: number; inputTokens: number; outputTokens: number },
) {
  const committed = outcome.kind === "committed"
  const { data, error } = await db.rpc("national_settle_api_usage", {
    p_usage_id: usageId,
    p_outcome: outcome.kind,
    p_actual_cost_pence: committed ? outcome.costPence : null,
    p_actual_units: committed && outcome.provider === "firecrawl" ? outcome.credits : null,
    p_actual_input_tokens: committed && outcome.provider === "openai" ? outcome.inputTokens : null,
    p_actual_output_tokens: committed && outcome.provider === "openai" ? outcome.outputTokens : null,
  })
  if (error) throw new Error(`national_settle_api_usage failed: ${error.message}`)
  return firstRow<SettleResult>(data, "national_settle_api_usage")
}

/** Stores a source's scan result; "lease_lost" means this worker expired or was superseded and must stop. */
export async function recordSourceScan(
  db: SupabaseClient,
  input: {
    runId: string
    leaseOwner: string
    sourceId: string
    status: "unchanged" | "changed" | "failed" | "skipped"
    httpStatus?: number | null
    errorCode?: string | null
    errorMessage?: string | null
    contentHash?: string | null
    evidenceExcerpt?: string | null
    discoveredOfferCount?: number | null
  },
) {
  const { data, error } = await db.rpc("national_record_source_scan", {
    p_run_id: input.runId,
    p_lease_owner: input.leaseOwner,
    p_source_id: input.sourceId,
    p_status: input.status,
    p_http_status: input.httpStatus ?? null,
    p_error_code: input.errorCode ?? null,
    p_error_message: input.errorMessage ?? null,
    p_content_hash: input.contentHash ?? null,
    p_evidence_excerpt: input.evidenceExcerpt ?? null,
    p_discovered_offer_count: input.discoveredOfferCount ?? null,
  })
  if (error) throw new Error(`national_record_source_scan failed: ${error.message}`)
  const row = firstRow<{ result: RecordScanResult; source_scan_id: string | null }>(data, "national_record_source_scan")
  return { result: row.result, sourceScanId: row.source_scan_id }
}
