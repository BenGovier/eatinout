import type { NextRequest } from "next/server"
import { handleGetCandidate } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return handleGetCandidate(req, id)
}
