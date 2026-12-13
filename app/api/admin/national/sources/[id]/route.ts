import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleUpdateSource } from "@/lib/national/automation/handlers"

export const dynamic = "force-dynamic"

async function PATCH_handler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return handleUpdateSource(req, id)
}

export const PATCH = withAdminRoute(PATCH_handler)
