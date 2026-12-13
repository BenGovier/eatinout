import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleGetCandidate } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"

async function GET_handler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return handleGetCandidate(req, id)
}

export const GET = withAdminRoute(GET_handler)
