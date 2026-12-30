import "./dish25.css"
import { HomeTracking } from "@/components/homepage/home-tracking"
import { Dish25Header } from "@/components/dish25/dish25-header"
import { Dish25Hero } from "@/components/dish25/dish25-hero"
import { NationalBrands } from "@/components/dish25/national-brands"
import { DishcoverCollab } from "@/components/dish25/dishcover-collab"
import { LocalOffers } from "@/components/dish25/local-offers"
import { FeedToTable } from "@/components/dish25/feed-to-table"
import { Dish25Faq } from "@/components/dish25/dish25-faq"
import { CampaignFooter } from "@/components/dish25/campaign-footer"
import { StickyPremiumCta } from "@/components/dish25/sticky-premium-cta"
import { Dish25OfferProvider } from "@/components/dish25/offer-provider"
import type { Dish25Brand, Dish25Highlight } from "@/components/dish25/national-selection"
import type { Dish25Pricing } from "@/components/dish25/premium-pricing"

export function Dish25Page({
  className,
  brands,
  highlights,
  pricing,
}: {
  className: string
  brands: Dish25Brand[]
  highlights: Dish25Highlight[]
  pricing: Dish25Pricing | null
}) {
  return (
    <div className={`d25 ${className}`}>
      <Dish25OfferProvider>
        <Dish25Header />
        <main>
          <Dish25Hero />
          <NationalBrands brands={brands} highlights={highlights} />
          <DishcoverCollab />
          <LocalOffers pricing={pricing} />
          <FeedToTable />
          <Dish25Faq />
        </main>
        <CampaignFooter />
        <StickyPremiumCta />
      </Dish25OfferProvider>
      <HomeTracking />
    </div>
  )
}
