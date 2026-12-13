import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleGetTaxonomy } from "@/lib/national/classification/handlers"

export const dynamic = "force-dynamic"

async function GET_handler(req: NextRequest) {
  return handleGetTaxonomy(req)
}

export const GET = withAdminRoute(GET_handler)
