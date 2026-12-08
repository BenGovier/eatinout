import type { NextRequest } from "next/server"
import { handleListCandidates } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"

export function GET(req: NextRequest) {
  return handleListCandidates(req)
}
