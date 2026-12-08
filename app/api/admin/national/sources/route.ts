import type { NextRequest } from "next/server"
import { handleCreateSource, handleListSources } from "@/lib/national/automation/handlers"

export const dynamic = "force-dynamic"

export function GET(req: NextRequest) {
  return handleListSources(req)
}

export function POST(req: NextRequest) {
  return handleCreateSource(req)
}
