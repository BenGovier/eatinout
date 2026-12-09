import type { NextRequest } from "next/server"
import { handleConfirmReview } from "@/lib/national/merchant-management-handlers"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string; offerId: string }> }

export async function POST(req: NextRequest, { params }: Context) {
  const { id, offerId } = await params
  return handleConfirmReview(req, id, offerId)
}
