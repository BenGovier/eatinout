import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleApproveCandidate } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"

async function POST_handler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return handleApproveCandidate(req, id)
}

export const POST = withAdminRoute(POST_handler)
