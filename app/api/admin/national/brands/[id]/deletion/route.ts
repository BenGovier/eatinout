import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleDeleteBrand, handleDeletionCheck } from "@/lib/national/merchant-management-handlers"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string }> }

/** What prevents this merchant from being deleted. */
async function GET_handler(req: NextRequest, { params }: Context) {
  const { id } = await params
  return handleDeletionCheck(req, id)
}

/** Permanently deletes a merchant with no published offers, claims or tracking history. */
async function POST_handler(req: NextRequest, { params }: Context) {
  const { id } = await params
  return handleDeleteBrand(req, id)
}

export const GET = withAdminRoute(GET_handler)
export const POST = withAdminRoute(POST_handler)
