import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { handleGetOfferClassification, handleSetOfferClassification } from "@/lib/national/classification/handlers"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string; offerId: string }> }

async function GET_handler(req: NextRequest, { params }: Context) {
  const { offerId } = await params
  return handleGetOfferClassification(req, offerId)
}

async function PUT_handler(req: NextRequest, { params }: Context) {
  const { offerId } = await params
  return handleSetOfferClassification(req, offerId)
}

export const GET = withAdminRoute(GET_handler)
export const PUT = withAdminRoute(PUT_handler)
