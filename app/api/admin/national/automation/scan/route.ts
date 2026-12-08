import type { NextRequest } from "next/server"
import { handleScanNow } from "@/lib/national/automation/discovery-handlers"

export const dynamic = "force-dynamic"
export const maxDuration = 300

export function POST(req: NextRequest) {
  return handleScanNow(req)
}
