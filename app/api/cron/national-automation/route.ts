import { timingSafeEqual } from "node:crypto"
import { NextResponse } from "next/server"
import supabaseAdmin from "@/lib/supabase/admin"
import { runScheduledScan } from "@/lib/national/automation/discovery"
import { SETTINGS_ID } from "@/lib/national/automation/settings"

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

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return NextResponse.json({ status: "not_configured" }, { status: 503 })
  if (!authorised(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ status: "unauthorised" }, { status: 401 })
  }

  const { data: settings, error } = await supabaseAdmin
    .from("national_automation_settings")
    .select("scheduled_scanning_enabled")
    .eq("id", SETTINGS_ID)
    .maybeSingle<{ scheduled_scanning_enabled: boolean }>()
  if (error) {
    console.error("[national-automation] cron_settings_failed", { code: error.code })
    return NextResponse.json({ status: "settings_unavailable" }, { status: 500 })
  }
  if (!settings?.scheduled_scanning_enabled) return NextResponse.json({ status: "scheduled_scanning_disabled" })

  const deadline = Date.now() + RUN_BUDGET_MS
  try {
    const result = await runScheduledScan(supabaseAdmin, { limit: SCHEDULED_SOURCE_LIMIT, deadline })
    if (result.status !== "completed" && result.status !== "lease_lost") {
      return NextResponse.json({ status: result.status, runId: result.runId })
    }
    return NextResponse.json({
      status: result.status,
      runId: result.runId,
      sourcesScanned: result.sources.length,
      sourcesFailed: result.sources.filter((source) => source.scanStatus === "failed").length,
      stoppedForTime: result.stoppedForTime ?? false,
      automation: result.automation ?? null,
      expired: result.expired ?? 0,
    })
  } catch (runError) {
    console.error("[national-automation] cron_run_failed", {
      message: runError instanceof Error ? runError.message.slice(0, 200) : "unknown",
    })
    return NextResponse.json({ status: "failed" }, { status: 500 })
  }
}
