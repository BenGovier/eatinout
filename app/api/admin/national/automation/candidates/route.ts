import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleListCandidates } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"

function GET_handler(req: NextRequest) {
  return handleListCandidates(req)
}

export const GET = withAdminRoute(GET_handler)
