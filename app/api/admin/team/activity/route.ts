import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { queryActivity } from "@/lib/admin/team"
import { teamResponse } from "@/lib/admin/team-http"

export const dynamic = "force-dynamic"

const PAGE_SIZE = 50

export const GET = withAdminRoute(async (req: Request) =>
  teamResponse(async () => {
    const search = new URL(req.url).searchParams
    const before = Number(search.get("before")) || null
    const rows = await queryActivity(
      { actor: search.get("actor"), module: search.get("module"), from: search.get("from"), to: search.get("to") },
      PAGE_SIZE,
      before,
    )
    return { entries: rows, nextBefore: rows.length === PAGE_SIZE ? (rows[rows.length - 1].id as number) : null }
  }),
)
