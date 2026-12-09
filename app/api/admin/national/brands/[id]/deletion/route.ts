import type { NextRequest } from "next/server"
import { handleDeleteBrand, handleDeletionCheck } from "@/lib/national/merchant-management-handlers"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string }> }

/** What prevents this merchant from being deleted. */
export async function GET(req: NextRequest, { params }: Context) {
  const { id } = await params
  return handleDeletionCheck(req, id)
}

/** Permanently deletes a merchant with no published offers, claims or tracking history. */
export async function POST(req: NextRequest, { params }: Context) {
  const { id } = await params
  return handleDeleteBrand(req, id)
}
