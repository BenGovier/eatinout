import type { NextRequest } from "next/server"
import { handleListSourceImages } from "@/lib/national/automation/handlers"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return handleListSourceImages(req, id)
}
