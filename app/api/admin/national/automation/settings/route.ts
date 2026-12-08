import type { NextRequest } from "next/server"
import { handleGetSettings, handleUpdateSettings } from "@/lib/national/automation/handlers"

export const dynamic = "force-dynamic"

export function GET(req: NextRequest) {
  return handleGetSettings(req)
}

export function PUT(req: NextRequest) {
  return handleUpdateSettings(req)
}
