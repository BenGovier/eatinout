import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleScanNow } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"
export const maxDuration = 300

function POST_handler(req: NextRequest) {
  return handleScanNow(req)
}

export const POST = withAdminRoute(POST_handler)
