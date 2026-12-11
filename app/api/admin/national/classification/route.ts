import type { NextRequest } from "next/server"
import { handleClassificationBackfill, handleClassificationOverview } from "@/lib/national/classification/handlers"

export const dynamic = "force-dynamic"
export const maxDuration = 120

export async function GET(req: NextRequest) {
  return handleClassificationOverview(req)
}

export async function POST(req: NextRequest) {
  return handleClassificationBackfill(req)
}
