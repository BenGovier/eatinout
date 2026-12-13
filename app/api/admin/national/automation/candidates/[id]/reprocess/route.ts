import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleReprocessCandidate } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"
export const maxDuration = 300

async function POST_handler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return handleReprocessCandidate(req, id)
}

export const POST = withAdminRoute(POST_handler)
