import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleClassificationBackfill, handleClassificationOverview } from "@/lib/national/classification/handlers"

export const dynamic = "force-dynamic"
export const maxDuration = 120

async function GET_handler(req: NextRequest) {
  return handleClassificationOverview(req)
}

async function POST_handler(req: NextRequest) {
  return handleClassificationBackfill(req)
}

export const GET = withAdminRoute(GET_handler)
export const POST = withAdminRoute(POST_handler)
