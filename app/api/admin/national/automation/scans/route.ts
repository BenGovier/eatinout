import type { NextRequest } from "next/server"
import { handleScanHistory } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"

export function GET(req: NextRequest) {
  return handleScanHistory(req)
}
