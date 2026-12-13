import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { listAssignableAdmins } from "@/lib/support/conversations"
import { json, withSupportAdmin } from "@/lib/support/http"

export const dynamic = "force-dynamic"

async function GET_handler(req: NextRequest) {
  return withSupportAdmin(req, async ({ store }) => json({ admins: await listAssignableAdmins(store) }))
}

export const GET = withAdminRoute(GET_handler)
