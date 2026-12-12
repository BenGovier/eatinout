import type { Metadata } from "next"
import { cookies } from "next/headers"
import { notFound } from "next/navigation"
import jwt from "jsonwebtoken"
import { getMerchantBySlug, listDiscoveryMerchants, MERCHANT_SLUG_PATTERN } from "@/lib/national/merchants"
import type { DiscoveryMerchant } from "@/lib/national/discovery"
import { displayCategories, recommendMerchants } from "@/lib/national/recommendations"
import { MerchantDetail } from "@/components/national/merchant-detail"

export const dynamic = "force-dynamic"

type Props = { params: Promise<{ slug: string }> }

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

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  if (!MERCHANT_SLUG_PATTERN.test(slug)) return {}
  const merchant = await getMerchantBySlug(slug).catch(() => null)
  if (!merchant) return { title: "Big Brands | Eatinout" }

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

export default async function MerchantPage({ params }: Props) {
  const { slug } = await params
  const [merchant, catalogue, signedIn] = await Promise.all([loadMerchant(slug), loadCatalogue(), isSignedIn()])
  const ownOffers = catalogue.find((entry) => entry.id === merchant.id)?.offers ?? []
  const categoriesByOffer = Object.fromEntries(ownOffers.map((offer) => [offer.id, displayCategories(offer.categories)]))
  const recommendations = recommendMerchants(catalogue, merchant.id)

  return (
    <MerchantDetail
      merchant={merchant}
      signedIn={signedIn}
      categoriesByOffer={categoriesByOffer}
      recommendations={recommendations}
    />
  )
}
