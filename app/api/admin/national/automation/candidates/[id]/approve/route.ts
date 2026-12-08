import type { NextRequest } from "next/server"
import { handleApproveCandidate } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return handleApproveCandidate(req, id)
}
