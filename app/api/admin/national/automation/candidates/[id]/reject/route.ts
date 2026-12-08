import type { NextRequest } from "next/server"
import { handleRejectCandidate } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return handleRejectCandidate(req, id)
}
