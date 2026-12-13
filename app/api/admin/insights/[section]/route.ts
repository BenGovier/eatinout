import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleInsightsRequest } from "@/lib/admin-insights/handler"

export const dynamic = "force-dynamic"

async function GET_handler(req: NextRequest, { params }: { params: Promise<{ section: string }> }) {
  const { section } = await params
  return handleInsightsRequest(req, section)
}

export const GET = withAdminRoute(GET_handler)
