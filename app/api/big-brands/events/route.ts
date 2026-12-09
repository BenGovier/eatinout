import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import jwt from "jsonwebtoken"
import { OFFER_ID_PATTERN } from "@/lib/national/public-offer-rules"
import { recordMerchantEvent } from "@/lib/national/merchant-events"
import { MERCHANT_SLUG_PATTERN } from "@/lib/national/merchants"

export const dynamic = "force-dynamic"

// Claims are recorded by the claim endpoint. registration_completed is only accepted from a signed-in session.
const CLIENT_EVENT_TYPES = ["merchant_view", "offer_click", "registration_started", "registration_completed"] as const
type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number]

const NO_STORE = { "Cache-Control": "no-store" }
const accepted = () => new NextResponse(null, { status: 204, headers: NO_STORE })
const rejected = () => NextResponse.json({ error: "Invalid event." }, { status: 400, headers: NO_STORE })

function optionalUserId(token: string | undefined): string | null {
  const secret = process.env.JWT_SECRET
  if (!token || !secret) return null
  try {
    const decoded = jwt.verify(token, secret)
    const userId = typeof decoded === "object" && decoded !== null ? (decoded as { userId?: unknown }).userId : null
    return typeof userId === "string" && userId.trim() !== "" ? userId : null
  } catch {
    return null
  }
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return rejected()
  }
  if (typeof body !== "object" || body === null) return rejected()
  const { type, merchantSlug, offerId } = body as Record<string, unknown>

  if (typeof type !== "string" || !(CLIENT_EVENT_TYPES as readonly string[]).includes(type)) return rejected()
  if (typeof merchantSlug !== "string" || !MERCHANT_SLUG_PATTERN.test(merchantSlug) || merchantSlug.length > 120) {
    return rejected()
  }
  if (offerId !== undefined && (typeof offerId !== "string" || !OFFER_ID_PATTERN.test(offerId))) return rejected()
  if (type !== "merchant_view" && offerId === undefined) return rejected()

  try {
    const { supabaseAdmin } = await import("@/lib/supabase/admin")
    const { data: brand, error } = await supabaseAdmin
      .from("national_brands")
      .select("id")
      .eq("slug", merchantSlug)
      .eq("status", "active")
      .maybeSingle<{ id: string }>()
    if (error || !brand) return accepted()

    if (typeof offerId === "string") {
      const { data: offer, error: offerError } = await supabaseAdmin
        .from("national_offers")
        .select("id")
        .eq("id", offerId)
        .eq("brand_id", brand.id)
        .maybeSingle<{ id: string }>()
      if (offerError || !offer) return accepted()
    }

    const cookieStore = await cookies()
    const userId = optionalUserId(cookieStore.get("auth_token")?.value)
    if (type === "registration_completed" && !userId) return accepted()
    await recordMerchantEvent({
      type: type as ClientEventType,
      brandId: brand.id,
      offerId: typeof offerId === "string" ? offerId : null,
      userId,
    })
  } catch (error) {
    console.error("[big-brands/events] Failed:", error instanceof Error ? error.message : "unknown error")
  }
  return accepted()
}
