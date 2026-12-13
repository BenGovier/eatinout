import { NextResponse } from "next/server"
import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { activityCsv, queryActivity, TeamError } from "@/lib/admin/team"

export const dynamic = "force-dynamic"

/** Requires Super Admin plus the "exports" capability; the route wrapper logs each export. */
export const GET = withAdminRoute(async (req: Request) => {
  try {
    const search = new URL(req.url).searchParams
    const rows = await queryActivity(
      { actor: search.get("actor"), module: search.get("module"), from: search.get("from"), to: search.get("to") },
      5000,
    )
    const stamp = new Date().toISOString().slice(0, 10)
    return new NextResponse(activityCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="staff-activity-${stamp}.csv"`,
        "Cache-Control": "no-store",
      },
    })
  } catch (error) {
    const status = error instanceof TeamError ? error.status : 500
    return NextResponse.json({ success: false, message: "Couldn't export the activity log" }, { status })
  }
})
