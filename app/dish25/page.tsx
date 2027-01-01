import type { Metadata, Viewport } from "next"
import { unstable_cache } from "next/cache"
import { DM_Sans, Fraunces } from "next/font/google"
import { listHomeCatalogue, type FeaturedOffer, type PublicMerchantSummary } from "@/lib/national/merchants"
import { Dish25Page } from "@/components/dish25/dish25-page"
import { selectHighlights, selectNationalBrands } from "@/components/dish25/national-selection"
import { loadDish25Pricing, type Dish25Pricing } from "@/components/dish25/premium-pricing"

const dmSans = DM_Sans({ subsets: ["latin"], variable: "--d25-font-sans", display: "swap" })
const fraunces = Fraunces({ subsets: ["latin"], style: ["italic"], variable: "--d25-font-serif", display: "swap" })

export const revalidate = 30

export const metadata: Metadata = {
  title: "Dishcover in Food × EatinOut | 25% off Premium with DISH25",
  description:
    "Free offers at big chains with an EatinOut account. Use code DISH25 at checkout for 25% off EatinOut Premium membership and exclusive local independent offers.",
  alternates: { canonical: "/dish25" },
}

export const viewport: Viewport = {
  themeColor: "#FFFFFF",
}

// Same cache key and freshness as the homepage, so both read one shared catalogue entry.
const getHomeCatalogue = unstable_cache(() => listHomeCatalogue(), ["home-national-catalogue"], { revalidate: 30 })

async function loadCatalogue(): Promise<{ merchants: PublicMerchantSummary[]; featuredOffers: FeaturedOffer[] }> {
  try {
    return await getHomeCatalogue()
  } catch (error) {
    console.error("[dish25] National catalogue lookup failed:", error instanceof Error ? error.message : error)
    return { merchants: [], featuredOffers: [] }
  }
}

const getPricing = unstable_cache(() => loadDish25Pricing(), ["dish25-premium-pricing"], { revalidate: 300 })

async function loadPricing(): Promise<Dish25Pricing | null> {
  try {
    return await getPricing()
  } catch (error) {
    console.error("[dish25] Premium pricing lookup failed:", error instanceof Error ? error.message : error)
    return null
  }
}

export default async function Dish25Route() {
  const [{ merchants, featuredOffers }, pricing] = await Promise.all([loadCatalogue(), loadPricing()])
  const brands = selectNationalBrands(merchants)
  const highlights = selectHighlights(featuredOffers, brands)

  return (
    <Dish25Page
      className={`${dmSans.variable} ${fraunces.variable}`}
      brands={brands}
      highlights={highlights}
      pricing={pricing}
    />
  )
}
