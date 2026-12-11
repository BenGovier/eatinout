import "./home.css"
import "@/app/asignup/asignup-styles.css"
import type { FeaturedOffer, PublicMerchantSummary } from "@/lib/national/merchants"
import { OfferCarousel } from "@/components/homepage/offer-carousel"
import { HomeMotion } from "@/components/homepage/home-motion"
import { Footer } from "@/components/asignup/footer"
import { HomeHeader } from "@/components/homepage/home-header"
import { HomeHero } from "@/components/homepage/home-hero"
import type { ShowcaseBrand } from "@/components/homepage/logo-showcase"
import { PREVIEW_BRAND_ROSTER, showsPreviewRoster } from "@/components/homepage/brand-roster"
import { CategoryRoutes } from "@/components/homepage/category-routes"
import { HowItWorks } from "@/components/homepage/how-it-works"
import { LocalMembership } from "@/components/homepage/local-membership"
import { FinalCta } from "@/components/homepage/final-cta"
import { HomeTestimonials } from "@/components/homepage/home-testimonials"
import { HomeFaq } from "@/components/homepage/home-faq"
import { HomeTracking } from "@/components/homepage/home-tracking"

/** Every active brand with a live offer, deduplicated by brand ID, independent of featured offers. */
function toShowcase(merchants: PublicMerchantSummary[]) {
  const seen = new Set<string>()
  const brands: ShowcaseBrand[] = []
  const brandNames: string[] = []
  for (const m of merchants) {
    if (seen.has(m.id) || m.live_offer_count < 1) continue
    seen.add(m.id)
    brandNames.push(m.name)
    if (m.logo_url) brands.push({ id: m.id, name: m.name, logoUrl: m.logo_url })
  }
  return { brands, brandNames }
}

export function HomePage({
  merchants,
  featuredOffers,
}: {
  merchants: PublicMerchantSummary[]
  featuredOffers: FeaturedOffer[]
  failed: boolean
}) {
  const { brands, brandNames } = showsPreviewRoster()
    ? { brands: PREVIEW_BRAND_ROSTER, brandNames: PREVIEW_BRAND_ROSTER.map((b) => b.name) }
    : toShowcase(merchants)
  return (
    <div className="eo-home min-h-screen font-sans">
      <HomeHeader />
      <main>
        <HomeHero brands={brands} brandNames={brandNames} />
        <CategoryRoutes />
        <OfferCarousel offers={featuredOffers} />
        <HowItWorks />
        <LocalMembership />
        <FinalCta />
        <HomeTestimonials />
        <HomeFaq />
      </main>
      <div id="home-footer" className="asignup-container bg-[var(--eo-white)]">
        <Footer />
      </div>
      <HomeTracking />
      <HomeMotion />
    </div>
  )
}
