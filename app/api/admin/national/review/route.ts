import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleReviewDashboard } from "@/lib/national/merchant-management-handlers"

export const dynamic = "force-dynamic"

function GET_handler(req: NextRequest) {
  return handleReviewDashboard(req)
}

export const GET = withAdminRoute(GET_handler)
