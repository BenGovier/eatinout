import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleResolveTask } from "@/lib/national/merchant-management-handlers"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string }> }

async function POST_handler(req: NextRequest, { params }: Context) {
  const { id } = await params
  return handleResolveTask(req, id)
}

export const POST = withAdminRoute(POST_handler)
