import { timingSafeEqual } from "node:crypto"
import { NextResponse } from "next/server"
import supabaseAdmin from "@/lib/supabase/admin"
import { runScheduledScan } from "@/lib/national/automation/discovery"
import { SETTINGS_ID } from "@/lib/national/automation/settings"
import { scheduleDeadlineRescans } from "@/lib/national/merchant-management"
import { processClassificationQueue } from "@/lib/national/classification/queue"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300

const SCHEDULED_SOURCE_LIMIT = 20
/** Leave room under maxDuration for the last source, publication and finishing the run. */
const RUN_BUDGET_MS = 220_000

function authorised(header: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`)
  const given = Buffer.from(header ?? "")
  return given.length === expected.length && timingSafeEqual(given, expected)
}

const DEADLINE_BATCH_LIMIT = 500

type DeadlineResult =
  | { status: "enforced"; hidden: number; expired: number; reviewMissed: number }
  | { status: "not_installed" }
  | { status: "failed" }

/** Hides published offers whose expiry or review deadline has passed. Never resumes an offer. */
async function enforceOfferDeadlines(): Promise<DeadlineResult> {
  const { data, error } = await supabaseAdmin.rpc("national_enforce_offer_deadlines", {
    p_limit: DEADLINE_BATCH_LIMIT,
  })
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return { status: "not_installed" }
    console.error("[national-automation] deadline_enforcement_failed", { code: error.code })
    return { status: "failed" }
  }
  const rows = (data ?? []) as { offer_id: string; reason: string }[]
  const result = {
    status: "enforced" as const,
    hidden: rows.length,
    expired: rows.filter((row) => row.reason === "expired").length,
    reviewMissed: rows.filter((row) => row.reason !== "expired").length,
  }
  if (rows.length > 0) console.info("[national-automation] deadlines_enforced", result)
  return result
}

/** Time reserved for classifying queued offers from stored data; it never scans websites. */
const CLASSIFY_BUDGET_MS = 45_000
const CLASSIFY_BATCH = 25

async function classifyQueuedOffers(deadline: number) {
  try {
    return await processClassificationQueue(supabaseAdmin, { limit: CLASSIFY_BATCH, deadline })
  } catch (error) {
    console.error("[national-automation] classification_failed", {
      message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    })
    return { status: "failed" as const }
  }
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return NextResponse.json({ status: "not_configured" }, { status: 503 })
  if (!authorised(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ status: "unauthorised" }, { status: 401 })
  }

  // Expiry and review deadlines are enforced on every run, independently of the scanning switch.
  const deadlines = await enforceOfferDeadlines()

  const { data: settings, error } = await supabaseAdmin
    .from("national_automation_settings")
    .select("scheduled_scanning_enabled")
    .eq("id", SETTINGS_ID)
    .maybeSingle<{ scheduled_scanning_enabled: boolean }>()
  if (error) {
    console.error("[national-automation] cron_settings_failed", { code: error.code })
    return NextResponse.json({ status: "settings_unavailable" }, { status: 500 })
  }
  if (!settings?.scheduled_scanning_enabled) {
    const classification = await classifyQueuedOffers(Date.now() + CLASSIFY_BUDGET_MS)
    return NextResponse.json({ status: "scheduled_scanning_disabled", deadlines, classification })
  }

  // Offers expiring or reaching review within 48 hours get their source rescanned first, to look for a renewal.
  const rescans = await scheduleDeadlineRescans(supabaseAdmin, new Date(), SCHEDULED_SOURCE_LIMIT)

  const deadline = Date.now() + RUN_BUDGET_MS
  try {
    const result = await runScheduledScan(supabaseAdmin, { limit: SCHEDULED_SOURCE_LIMIT, deadline })
    // Classification runs after scanning, in its own try, so a classification failure never affects the scan.
    // deadline is 220s into the run; deadline + 60s keeps classification inside maxDuration (300s).
    const classification = await classifyQueuedOffers(Math.min(Date.now() + CLASSIFY_BUDGET_MS, deadline + 60_000))
    if (result.status !== "completed" && result.status !== "lease_lost") {
      return NextResponse.json({ status: result.status, runId: result.runId, deadlines, rescans, classification })
    }
    return NextResponse.json({
      classification,
      status: result.status,
      runId: result.runId,
      sourcesScanned: result.sources.length,
      sourcesFailed: result.sources.filter((source) => source.scanStatus === "failed").length,
      stoppedForTime: result.stoppedForTime ?? false,
      automation: result.automation ?? null,
      expired: result.expired ?? 0,
      renewal: result.renewal ?? null,
      deadlines,
      rescans,
    })
  } catch (runError) {
    console.error("[national-automation] cron_run_failed", {
      message: runError instanceof Error ? runError.message.slice(0, 200) : "unknown",
    })
    return NextResponse.json({ status: "failed" }, { status: 500 })
  }
}
