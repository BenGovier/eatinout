import type { NextRequest } from "next/server"
import { handleReviewDashboard } from "@/lib/national/merchant-management-handlers"

export const dynamic = "force-dynamic"

export function GET(req: NextRequest) {
  return handleReviewDashboard(req)
}
