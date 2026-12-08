import type { NextRequest } from "next/server"
import { handleUpdateSource } from "@/lib/national/automation/handlers"

export const dynamic = "force-dynamic"

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return handleUpdateSource(req, id)
}
