import { NextResponse, type NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { verifyAdminToken } from "@/lib/auth-admin"
import { insightLoaders } from "./loaders"
import { resolvePeriod, type ReportingPeriod } from "./period"
import { INSIGHT_SECTIONS, type InsightSection, type PeriodSummary } from "./types"

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" }

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS })
}

function isSection(value: string): value is InsightSection {
  return (INSIGHT_SECTIONS as readonly string[]).includes(value)
}

function summarizePeriod(period: ReportingPeriod): PeriodSummary {
  return {
    range: period.range,
    days: period.days,
    startDate: period.startDate,
    endDate: period.endDate,
    previousStartDate: period.previousStartDate,
    previousEndDate: period.previousEndDate,
    includesToday: period.includesToday,
  }
}

async function defaultDb(): Promise<SupabaseClient> {
  // Imported lazily so the admin check runs before the service-role client is created
  return (await import("@/lib/supabase/admin")).default
}

export type InsightsDeps = { getDb?: () => Promise<SupabaseClient>; now?: () => Date }

/** Read-only, admin-only aggregates for one dashboard section. */
export async function handleInsightsRequest(req: NextRequest, section: string, deps: InsightsDeps = {}) {
  const admin = await verifyAdminToken(req)
  if (!admin.success) {
    // verifyAdminToken signals a valid session without the admin role via this message
    const forbidden = admin.message === "Unauthorized - Not an admin"
    return json({ success: false, message: forbidden ? "Forbidden" : "Unauthorized" }, forbidden ? 403 : 401)
  }

  if (!isSection(section)) return json({ success: false, message: "Unknown dashboard section" }, 404)

  const now = deps.now?.() ?? new Date()
  const { period, error } = resolvePeriod(req.nextUrl.searchParams, now)
  if (!period) return json({ success: false, message: error }, 400)

  try {
    const db = await (deps.getDb ?? defaultDb)()
    const data = await insightLoaders[section]({ db, period, now })
    return json({ success: true, section, generatedAt: now.toISOString(), period: summarizePeriod(period), data })
  } catch (failure) {
    console.error(`[admin/insights] ${section} failed:`, failure instanceof Error ? failure.message : "unknown error")
    return json({ success: false, message: "This section is temporarily unavailable" }, 500)
  }
}
