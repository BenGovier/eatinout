import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleGetSettings, handleUpdateSettings } from "@/lib/national/automation/handlers"

export const dynamic = "force-dynamic"

function GET_handler(req: NextRequest) {
  return handleGetSettings(req)
}

function PUT_handler(req: NextRequest) {
  return handleUpdateSettings(req)
}

export const GET = withAdminRoute(GET_handler)
export const PUT = withAdminRoute(PUT_handler)
