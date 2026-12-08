import type { NextRequest } from "next/server"
import { handleInsightsRequest } from "@/lib/admin-insights/handler"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest, { params }: { params: Promise<{ section: string }> }) {
  const { section } = await params
  return handleInsightsRequest(req, section)
}
