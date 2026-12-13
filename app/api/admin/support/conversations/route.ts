import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { listConversations } from "@/lib/support/conversations"
import { json, withSupportAdmin } from "@/lib/support/http"

export const dynamic = "force-dynamic"

async function GET_handler(req: NextRequest) {
  return withSupportAdmin(req, async ({ admin, store }) =>
    json(await listConversations(req.nextUrl.searchParams, admin, store)),
  )
}

export const GET = withAdminRoute(GET_handler)
