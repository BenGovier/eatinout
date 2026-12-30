import "./dish25.css"
import "@/app/asignup/asignup-styles.css"
import { Footer } from "@/components/asignup/footer"
import { HomeTracking } from "@/components/homepage/home-tracking"
import { Dish25Header } from "@/components/dish25/dish25-header"
import { Dish25Hero } from "@/components/dish25/dish25-hero"
import { NationalBrands } from "@/components/dish25/national-brands"
import { LocalOffers } from "@/components/dish25/local-offers"
import { FeedToTable } from "@/components/dish25/feed-to-table"
import { Dish25Faq } from "@/components/dish25/dish25-faq"
import { StickyPremiumCta } from "@/components/dish25/sticky-premium-cta"
import { Dish25OfferProvider } from "@/components/dish25/offer-provider"
import type { Dish25Brand, Dish25Highlight } from "@/components/dish25/national-selection"

export function Dish25Page({
  className,
  brands,
  highlights,
}: {
  className: string
  brands: Dish25Brand[]
  highlights: Dish25Highlight[]
}) {
  return (
    <div className={`d25 ${className}`}>
      <Dish25OfferProvider>
        <Dish25Header />
        <main>
          <Dish25Hero />
          <NationalBrands brands={brands} highlights={highlights} />
          <LocalOffers />
          <FeedToTable />
          <Dish25Faq />
        </main>
        <div className="asignup-container d25-footer" data-d25-avoid>
          <Footer />
        </div>
        <StickyPremiumCta />
      </Dish25OfferProvider>
      <HomeTracking />
    </div>
  )
}
