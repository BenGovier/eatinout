import { randomUUID } from "node:crypto"
import type { SupabaseClient } from "@supabase/supabase-js"
import { automationMasterSwitchOn, settleApiUsage } from "../automation/jobs"
import { openaiExtract, type ExtractFn } from "../automation/openai"
import { estimateTokens, openaiCostPence, providerConfig } from "../automation/provider-config"
import { SETTINGS_ID } from "../automation/settings"
import {
  CLASSIFICATION_SCHEMA,
  CLASSIFICATION_SYSTEM,
  classificationHash,
  classificationInput,
  classificationUserPrompt,
  mergeClassification,
  parseClassification,
  totalKeys,
} from "./classifier"
import { CLASSIFIER_VERSION } from "./taxonomy"

const MAX_OUTPUT_TOKENS = 300
const LEASE_SECONDS = 300
const RECONCILE_LIMIT = 500

export type ClassificationRunStatus = "completed" | "disabled" | "not_configured" | "ai_disabled" | "not_installed"

export type ClassificationRunSummary = {
  status: ClassificationRunStatus
  /** Offers that had no queue row and were queued by this run. */
  reconciled: number
  claimed: number
  classified: number
  retryScheduled: number
  needsAttention: number
  released: number
  budgetStopped: boolean
}

export type ClassificationDeps = { extract?: ExtractFn; env?: NodeJS.ProcessEnv }

const NOT_INSTALLED = new Set(["PGRST202", "42883", "PGRST205", "42P01"])

function emptySummary(status: ClassificationRunStatus): ClassificationRunSummary {
  return { status, reconciled: 0, claimed: 0, classified: 0, retryScheduled: 0, needsAttention: 0, released: 0, budgetStopped: false }
}

function firstRow<T>(data: unknown): T | null {
  return ((Array.isArray(data) ? data[0] : data) as T | null | undefined) ?? null
}

/**
 * Classifies queued offers from stored data only; never scans a website. Separate from discovery: a failure here
 * changes only the queue row, never the offer. Spend goes through the shared monthly budget before any request.
 */
export async function processClassificationQueue(
  db: SupabaseClient,
  options: { limit: number; deadline: number },
  deps: ClassificationDeps = {},
): Promise<ClassificationRunSummary> {
  const env = deps.env ?? process.env
  // Queues any offer the insert trigger missed. Database only, no AI spend, so it runs on every cron pass.
  const reconcile = await db.rpc("national_reconcile_classification_queue", { p_limit: RECONCILE_LIMIT })
  if (reconcile.error) {
    if (NOT_INSTALLED.has(reconcile.error.code ?? "")) return emptySummary("not_installed")
    throw new Error(`classification reconcile failed: ${reconcile.error.message}`)
  }
  const reconciled = typeof reconcile.data === "number" ? reconcile.data : Number(reconcile.data ?? 0) || 0
  const withReconciled = (summary: ClassificationRunSummary) => ({ ...summary, reconciled })

  if (!automationMasterSwitchOn(env)) return withReconciled(emptySummary("disabled"))
  const config = providerConfig(env)
  if (!config.openaiApiKey) return withReconciled(emptySummary("not_configured"))
  const extract = deps.extract ?? openaiExtract

  const settings = await db
    .from("national_automation_settings")
    .select("ai_extraction_enabled")
    .eq("id", SETTINGS_ID)
    .maybeSingle<{ ai_extraction_enabled: boolean }>()
  if (settings.error) throw new Error(`classification settings unavailable: ${settings.error.message}`)
  if (!settings.data?.ai_extraction_enabled) return withReconciled(emptySummary("ai_disabled"))

  const leaseOwner = `classify-${randomUUID()}`
  const claim = await db.rpc("national_claim_offer_classifications", {
    p_lease_owner: leaseOwner,
    p_limit: options.limit,
    p_lease_seconds: LEASE_SECONDS,
  })
  if (claim.error) {
    if (NOT_INSTALLED.has(claim.error.code ?? "")) return withReconciled(emptySummary("not_installed"))
    throw new Error(`classification claim failed: ${claim.error.message}`)
  }
  const claimed = ((claim.data ?? []) as { claimed_offer_id: string; attempts: number }[])
  const summary = withReconciled(emptySummary("completed"))
  summary.claimed = claimed.length
  if (!claimed.length) return summary

  const tags = await db.from("tags").select("id, taxonomy_key").not("taxonomy_key", "is", null).eq("is_active", true)
  if (tags.error) throw new Error(`taxonomy unavailable: ${tags.error.message}`)
  const tagIdByKey = new Map(((tags.data ?? []) as { id: string | number; taxonomy_key: string }[]).map((t) => [t.taxonomy_key, String(t.id)]))

  const release = async (offerId: string) => {
    await db.rpc("national_release_offer_classification", { p_offer_id: offerId, p_lease_owner: leaseOwner })
    summary.released += 1
  }
  const fail = async (offerId: string, code: string) => {
    const { data, error } = await db.rpc("national_fail_offer_classification", {
      p_offer_id: offerId,
      p_lease_owner: leaseOwner,
      p_error_code: code,
    })
    if (error) throw new Error(`classification failure not recorded: ${error.message}`)
    if (data === "needs_attention") summary.needsAttention += 1
    else if (data === "retry_scheduled") summary.retryScheduled += 1
  }

  let stopped = false
  for (const item of claimed) {
    const offerId = item.claimed_offer_id
    if (stopped || Date.now() >= options.deadline) {
      await release(offerId)
      continue
    }
    try {
      const offer = await db
        .from("national_offers")
        .select("id, brand_id, title, deal_label, description, terms")
        .eq("id", offerId)
        .maybeSingle<{ id: string; brand_id: string; title: string; deal_label: string | null; description: string | null; terms: string | null }>()
      if (offer.error || !offer.data) {
        await release(offerId)
        continue
      }
      const brand = await db
        .from("national_brands")
        .select("name, description")
        .eq("id", offer.data.brand_id)
        .maybeSingle<{ name: string; description: string | null }>()
      const input = classificationInput(offer.data, brand.data ?? null)
      const hash = classificationHash(input)
      const user = classificationUserPrompt(input)
      const estimatedInput = estimateTokens(CLASSIFICATION_SYSTEM + user + JSON.stringify(CLASSIFICATION_SCHEMA))

      const reserve = await db.rpc("national_reserve_classification_budget", {
        p_idempotency_key: `cls:${offerId}:${item.attempts}:${leaseOwner}`.slice(0, 200),
        p_offer_id: offerId,
        p_estimated_cost_pence: Math.max(1, openaiCostPence(config, estimatedInput, MAX_OUTPUT_TOKENS)),
        p_estimated_input_tokens: estimatedInput,
        p_estimated_output_tokens: MAX_OUTPUT_TOKENS,
      })
      if (reserve.error) throw new Error(`reserve failed: ${reserve.error.message}`)
      const reservation = firstRow<{ result: string; usage_id: string | null }>(reserve.data)
      const result = reservation?.result ?? "unknown"
      if (result !== "reserved" || !reservation?.usage_id) {
        // Budget and switch limits are not the offer's fault: keep it queued without using an attempt.
        await release(offerId)
        if (["budget_exceeded", "monthly_token_limit", "ai_disabled", "not_configured"].includes(result)) {
          summary.budgetStopped = result === "budget_exceeded" || result === "monthly_token_limit"
          stopped = true
        }
        continue
      }
      const usageId = reservation.usage_id

      const auth = await db.rpc("national_authorize_classification_dispatch", { p_usage_id: usageId, p_lease_owner: leaseOwner })
      if (auth.error || auth.data !== "authorized") {
        await settleApiUsage(db, usageId, { kind: "released" })
        await release(offerId)
        if (auth.data === "ai_disabled") stopped = true
        continue
      }

      const out = await extract({
        apiKey: config.openaiApiKey,
        model: config.openaiModel,
        system: CLASSIFICATION_SYSTEM,
        user,
        schema: CLASSIFICATION_SCHEMA,
        schemaName: "national_offer_classification",
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      })
      if (out.kind === "not_charged") {
        await settleApiUsage(db, usageId, { kind: "committed", provider: "openai", costPence: 0, inputTokens: 0, outputTokens: 0 })
        await fail(offerId, out.code)
        continue
      }
      if (out.kind === "unknown") {
        // Billing unknown: the reservation stays counted at its estimate, as for extraction.
        await fail(offerId, out.code)
        continue
      }
      await settleApiUsage(db, usageId, {
        kind: "committed",
        provider: "openai",
        costPence: openaiCostPence(config, out.inputTokens, out.outputTokens),
        inputTokens: out.inputTokens,
        outputTokens: out.outputTokens,
      })
      const parsed = out.refusal || out.truncated ? null : parseClassification(out.content)
      if (!parsed) {
        await fail(offerId, out.refusal ? "model_refused" : "invalid_output")
        continue
      }
      const keys = mergeClassification(parsed, input)
      const tagIds = [...keys.food, ...keys.deal, ...keys.occasion, ...keys.price]
        .map((key) => tagIdByKey.get(key))
        .filter((id): id is string => Boolean(id))
      if (totalKeys(keys) === 0 || tagIds.length === 0) {
        await fail(offerId, "no_categories")
        continue
      }
      const done = await db.rpc("national_complete_offer_classification", {
        p_offer_id: offerId,
        p_lease_owner: leaseOwner,
        p_tag_ids: tagIds,
        p_input_hash: hash,
        p_classifier_version: CLASSIFIER_VERSION,
      })
      if (done.error) throw new Error(`complete failed: ${done.error.message}`)
      if (done.data === "classified") summary.classified += 1
      // Zero valid tags is never a success: it counts as a failed attempt (retry, then Needs attention).
      else if (done.data === "no_valid_tags") await fail(offerId, "no_categories")
    } catch (error) {
      console.error("[national-classification] offer_failed", {
        offerId,
        message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      })
      await fail(offerId, "internal_error").catch(() => {})
    }
  }
  return summary
}
