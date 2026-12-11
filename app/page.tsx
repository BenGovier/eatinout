import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { cookies } from "next/headers"
import { unstable_cache } from "next/cache"
import jwt from "jsonwebtoken"
import { listHomeCatalogue, type FeaturedOffer, type PublicMerchantSummary } from "@/lib/national/merchants"
import { HomePage } from "@/components/homepage/home-page"

const JWT_SECRET = process.env.JWT_SECRET as string

export const metadata: Metadata = {
  title: "EatinOut | Restaurant offers and discounts",
  description:
    "Restaurant offers and discounts. Big chains. Local independents. All in one place. Free big chain offers, membership optional.",
}

const ROLE_DESTINATIONS: Record<string, string> = {
  user: "/restaurants",
  admin: "/admin/dashboard",
  restaurant: "/dashboard",
}

async function getSignedInDestination(): Promise<string | null> {
  try {
    const cookieStore = await cookies()
    const token = cookieStore.get("auth_token")?.value
    if (!token) return null

    const decoded = jwt.verify(token, JWT_SECRET)
    if (!decoded || typeof decoded !== "object") return null

    const { userId, role } = decoded as { userId?: unknown; role?: unknown }
    if (typeof userId !== "string" || !userId || typeof role !== "string") return null

    return ROLE_DESTINATIONS[role] ?? null
  } catch {
    return null
  }
}

// Same 30-second freshness as /api/big-brands, so paused or expired offers drop off quickly. Errors are not cached.
const getHomeCatalogue = unstable_cache(() => listHomeCatalogue(), ["home-national-catalogue"], { revalidate: 30 })

async function loadCatalogue(): Promise<{
  merchants: PublicMerchantSummary[]
  featuredOffers: FeaturedOffer[]
  failed: boolean
}> {
  try {
    return { ...(await getHomeCatalogue()), failed: false }
  } catch (error) {
    console.error("[home] National catalogue lookup failed:", error instanceof Error ? error.message : error)
    return { merchants: [], featuredOffers: [], failed: true }
  }
}

export default async function RootPage() {
  const destination = await getSignedInDestination()

  // redirect() works by throwing, so it must stay outside the try/catch above.
  if (destination) {
    redirect(destination)
  }

  const { merchants, featuredOffers, failed } = await loadCatalogue()
  return <HomePage merchants={merchants} featuredOffers={featuredOffers} failed={failed} />
}
