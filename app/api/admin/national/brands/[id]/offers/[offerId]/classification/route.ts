import type { NextRequest } from "next/server"
import { handleGetOfferClassification, handleSetOfferClassification } from "@/lib/national/classification/handlers"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string; offerId: string }> }

export async function GET(req: NextRequest, { params }: Context) {
  const { offerId } = await params
  return handleGetOfferClassification(req, offerId)
}

export async function PUT(req: NextRequest, { params }: Context) {
  const { offerId } = await params
  return handleSetOfferClassification(req, offerId)
}
