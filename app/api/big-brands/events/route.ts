import { randomBytes } from "node:crypto"
import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import jwt from "jsonwebtoken"
import { CONSENT_COOKIE, hasAnalyticsConsent } from "@/lib/consent"
import { OFFER_ID_PATTERN } from "@/lib/national/public-offer-rules"
import {
  VISITOR_COOKIE,
  VISITOR_COOKIE_MAX_AGE_SECONDS,
  addRegistrationContext,
  attributionMetadata,
  cleanVisitorId,
  isShareChannel,
  isShareOutcome,
  recordMerchantEvent,
  recordVerifiedRegistration,
  resolveShareAttribution,
  visitorSharedOffer,
} from "@/lib/national/merchant-events"
import { MERCHANT_SLUG_PATTERN } from "@/lib/national/merchants"

export const dynamic = "force-dynamic"

// Claims are recorded by the claim endpoint and verified registrations by the registration endpoints.
// registration_completed from the browser only adds merchant context (or covers sign-ups made elsewhere) and is
// only accepted from a signed-in session.
const CLIENT_EVENT_TYPES = [
  "merchant_view",
  "offer_click",
  "registration_started",
  "registration_completed",
  "offer_share",
  "shared_visit",
] as const
type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number]

const NO_STORE = { "Cache-Control": "no-store" }
const REGISTRATION_FALLBACK_WINDOW_MS = 2 * 60 * 60 * 1000

// Link-preview fetchers and automation. Previews rarely run JavaScript, but some do; their visits are not counted.
const BOT_USER_AGENT =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|facebot|whatsapp|telegram|discord|slack|skypeuri|linkedin|embedly|pinterest|vkshare|redditbot|applebot|bingpreview|headless|lighthouse|phantomjs|puppeteer|playwright|python-requests|curl|wget/i

function isLikelyHuman(request: Request) {
  const agent = request.headers.get("user-agent") ?? ""
  if (!agent || BOT_USER_AGENT.test(agent)) return false
  const fetchSite = request.headers.get("sec-fetch-site")
  return fetchSite === null || fetchSite === "same-origin"
}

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

function respond(status: 204 | 400, visitor: { id: string | null; consent: boolean; existing: string | null }) {
  const response =
    status === 204
      ? new NextResponse(null, { status, headers: NO_STORE })
      : NextResponse.json({ error: "Invalid event." }, { status, headers: NO_STORE })
  if (visitor.consent && visitor.id) {
    response.cookies.set({
      name: VISITOR_COOKIE,
      value: visitor.id,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: VISITOR_COOKIE_MAX_AGE_SECONDS,
    })
  } else if (!visitor.consent && visitor.existing) {
    response.cookies.set({ name: VISITOR_COOKIE, value: "", path: "/", maxAge: 0 })
  }
  return response
}

async function isRecentVerifiedAccount(userId: string, now: Date) {
  const { supabaseAdmin } = await import("@/lib/supabase/admin")
  const { data, error } = await supabaseAdmin
    .from("users")
    .select("created_at, email_verified_at")
    .eq("id", userId)
    .maybeSingle<{ created_at: string | null; email_verified_at: string | null }>()
  if (error || !data?.created_at || !data.email_verified_at) return false
  return now.getTime() - new Date(data.created_at).getTime() <= REGISTRATION_FALLBACK_WINDOW_MS
}

export async function POST(request: Request) {
  const cookieStore = await cookies()
  const consent = hasAnalyticsConsent(cookieStore.get(CONSENT_COOKIE)?.value)
  const existing = cleanVisitorId(cookieStore.get(VISITOR_COOKIE)?.value)
  const visitor = {
    consent,
    existing,
    id: consent ? existing ?? randomBytes(18).toString("base64url") : null,
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return respond(400, visitor)
  }
  if (typeof body !== "object" || body === null) return respond(400, visitor)
  const { type, merchantSlug, offerId, channel, outcome } = body as Record<string, unknown>

  if (typeof type !== "string" || !(CLIENT_EVENT_TYPES as readonly string[]).includes(type)) return respond(400, visitor)
  if (typeof merchantSlug !== "string" || !MERCHANT_SLUG_PATTERN.test(merchantSlug) || merchantSlug.length > 120) {
    return respond(400, visitor)
  }
  if (offerId !== undefined && (typeof offerId !== "string" || !OFFER_ID_PATTERN.test(offerId))) {
    return respond(400, visitor)
  }
  if (type !== "merchant_view" && offerId === undefined) return respond(400, visitor)
  const isShareEvent = type === "offer_share" || type === "shared_visit"
  if (isShareEvent && !isShareChannel(channel)) return respond(400, visitor)
  if (type === "offer_share" && !isShareOutcome(outcome)) return respond(400, visitor)

  if (type === "shared_visit" && !isLikelyHuman(request)) return respond(204, visitor)

  try {
    const { supabaseAdmin } = await import("@/lib/supabase/admin")
    const { data: brand, error } = await supabaseAdmin
      .from("national_brands")
      .select("id")
      .eq("slug", merchantSlug)
      .eq("status", "active")
      .maybeSingle<{ id: string }>()
    if (error || !brand) return respond(204, visitor)

    if (typeof offerId === "string") {
      const { data: offer, error: offerError } = await supabaseAdmin
        .from("national_offers")
        .select("id")
        .eq("id", offerId)
        .eq("brand_id", brand.id)
        .maybeSingle<{ id: string }>()
      if (offerError || !offer) return respond(204, visitor)
    }

    const now = new Date()
    const userId = optionalUserId(cookieStore.get("auth_token")?.value)
    const eventOfferId = typeof offerId === "string" ? offerId : null

    if (type === "registration_completed") {
      if (!userId) return respond(204, visitor)
      if (await isRecentVerifiedAccount(userId, now)) {
        await recordVerifiedRegistration({ userId, visitorId: visitor.id, analyticsConsent: consent, now })
      }
      await addRegistrationContext(userId, brand.id, eventOfferId)
      return respond(204, visitor)
    }

    if (type === "shared_visit" && eventOfferId && (await visitorSharedOffer(visitor.id, eventOfferId, now))) {
      return respond(204, visitor)
    }

    const attribution =
      type === "registration_started" && consent ? await resolveShareAttribution({ visitorId: visitor.id }, now) : null

    await recordMerchantEvent(
      {
        type: type as ClientEventType,
        brandId: brand.id,
        offerId: eventOfferId,
        userId,
        visitorId: visitor.id,
        shareChannel: isShareEvent && isShareChannel(channel) ? channel : attribution?.channel ?? null,
        metadata:
          type === "offer_share" && isShareOutcome(outcome) ? { outcome } : attributionMetadata(attribution),
      },
      now,
    )
  } catch (error) {
    console.error("[big-brands/events] Failed:", error instanceof Error ? error.message : "unknown error")
  }
  return respond(204, visitor)
}
