import type { NextRequest } from "next/server"
import { handleReprocessCandidate } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"
export const maxDuration = 300

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return handleReprocessCandidate(req, id)
}
