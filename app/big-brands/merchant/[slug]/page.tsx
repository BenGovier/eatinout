import type { Metadata } from "next"
import { cookies, headers } from "next/headers"
import { notFound } from "next/navigation"
import jwt from "jsonwebtoken"
import { offerHeadline, offerPath, offerShareDescription } from "@/lib/national/offer-share"
import { OFFER_ID_PATTERN } from "@/lib/national/public-offer-rules"
import { getMerchantBySlug, listDiscoveryMerchants, MERCHANT_SLUG_PATTERN } from "@/lib/national/merchants"
import type { DiscoveryMerchant } from "@/lib/national/discovery"
import { displayCategories, recommendMerchants } from "@/lib/national/recommendations"
import { MerchantDetail } from "@/components/national/merchant-detail"
import { listLinkOnlyOfferIds } from "@/lib/national/link-only-offers"

export const dynamic = "force-dynamic"

type Props = {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ offer?: string | string[] }>
}

async function loadMerchant(slug: string) {
  if (!MERCHANT_SLUG_PATTERN.test(slug)) notFound()
  const merchant = await getMerchantBySlug(slug)
  if (!merchant) notFound()
  return merchant
}

/** Recommendations are optional: a catalogue or classification failure never blocks the merchant's own offers. */
async function loadCatalogue(): Promise<DiscoveryMerchant[]> {
  try {
    return await listDiscoveryMerchants()
  } catch {
    return []
  }
}

/** Presentation only: picks the CTA wording. The claim API independently verifies the session on every request. */
async function isSignedIn() {
  const token = (await cookies()).get("auth_token")?.value
  const secret = process.env.JWT_SECRET
  if (!token || !secret) return false
  try {
    const payload = jwt.verify(token, secret)
    return typeof payload === "object" && payload !== null && typeof (payload as { userId?: unknown }).userId === "string"
  } catch {
    return false
  }
}

function requestedOfferId(value: string | string[] | undefined) {
  return typeof value === "string" && OFFER_ID_PATTERN.test(value) ? value : null
}

async function requestOrigin() {
  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host")
  if (!host) return null
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")
  return `${proto}://${host}`
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params
  if (!MERCHANT_SLUG_PATTERN.test(slug)) return {}
  const merchant = await getMerchantBySlug(slug).catch(() => null)
  if (!merchant) return { title: "Big Brands | Eatinout" }

  const offerId = requestedOfferId((await searchParams).offer)
  const offer = offerId ? merchant.offers.find((entry) => entry.id === offerId) : undefined
  const image = merchant.main_image_url ?? merchant.logo_url
  if (offer) {
    const title = `${offerHeadline(merchant.name, offer)} | EatinOut`
    const description = offerShareDescription(merchant.name, offer)
    const origin = await requestOrigin()
    return {
      title,
      description,
      alternates: { canonical: `/big-brands/merchant/${merchant.slug}` },
      openGraph: {
        title,
        description,
        type: "website",
        siteName: "EatinOut",
        ...(origin ? { url: `${origin}${offerPath(merchant.slug, offer.id)}` } : {}),
        ...(image ? { images: [{ url: image, alt: `${merchant.name} on EatinOut` }] } : {}),
      },
      twitter: {
        card: image ? "summary_large_image" : "summary",
        title,
        description,
        ...(image ? { images: [image] } : {}),
      },
    }
  }

  const count = merchant.offers.length
  const title = `${merchant.name} offers | Eatinout`
  const description =
    merchant.description?.slice(0, 155) ??
    (count > 0
      ? `${count} ${merchant.name} ${count === 1 ? "offer" : "offers"} available free with an Eatinout account.`
      : `${merchant.name} offers on Eatinout.`)

  return {
    title,
    description,
    alternates: { canonical: `/big-brands/merchant/${merchant.slug}` },
    openGraph: {
      title,
      description,
      type: "website",
      ...(merchant.main_image_url ? { images: [{ url: merchant.main_image_url }] } : {}),
    },
  }
}

export default async function MerchantPage({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams])
  const [merchant, catalogue, signedIn] = await Promise.all([loadMerchant(slug), loadCatalogue(), isSignedIn()])
  const offerId = requestedOfferId(query.offer)
  const requestedOfferEnded = offerId !== null && !merchant.offers.some((offer) => offer.id === offerId)
  const ownOffers = catalogue.find((entry) => entry.id === merchant.id)?.offers ?? []
  const categoriesByOffer = Object.fromEntries(ownOffers.map((offer) => [offer.id, displayCategories(offer.categories)]))
  const recommendations = recommendMerchants(catalogue, merchant.id)
  // Guests always see the sign-in gate, so the method type is only read for signed-in visitors.
  const linkOnlyOfferIds = signedIn ? await listLinkOnlyOfferIds(merchant.offers.map((offer) => offer.id)) : []

  return (
    <MerchantDetail
      merchant={merchant}
      signedIn={signedIn}
      linkOnlyOfferIds={linkOnlyOfferIds}
      categoriesByOffer={categoriesByOffer}
      recommendations={recommendations}
      requestedOfferEnded={requestedOfferEnded}
    />
  )
}
