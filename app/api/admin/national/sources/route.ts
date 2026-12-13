import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleCreateSource, handleListSources } from "@/lib/national/automation/handlers"

export const dynamic = "force-dynamic"

function GET_handler(req: NextRequest) {
  return handleListSources(req)
}

function POST_handler(req: NextRequest) {
  return handleCreateSource(req)
}

export const GET = withAdminRoute(GET_handler)
export const POST = withAdminRoute(POST_handler)
