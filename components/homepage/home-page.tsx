import "./home.css"
import "@/app/asignup/asignup-styles.css"
import type { PublicMerchantSummary } from "@/lib/national/merchants"
import { merchantHref } from "@/components/national/big-brand-merchant-card"
import { Footer } from "@/components/asignup/footer"
import { HomeHeader } from "@/components/homepage/home-header"
import { HomeHero } from "@/components/homepage/home-hero"
import { BrandStrip } from "@/components/homepage/brand-strip"
import { NationalMerchants } from "@/components/homepage/national-merchants"
import { FeaturedSavings, type FeaturedSlide } from "@/components/homepage/featured-savings"
import { LocalMembership } from "@/components/homepage/local-membership"
import { HowItWorks } from "@/components/homepage/how-it-works"
import { HomeTestimonials } from "@/components/homepage/home-testimonials"
import { FinalCta } from "@/components/homepage/final-cta"
import { HomeFaq } from "@/components/homepage/home-faq"
import { StickyCta } from "@/components/homepage/sticky-cta"
import { HomeTracking } from "@/components/homepage/home-tracking"

const FEATURED_LIMIT = 5

/** Live offers with approved merchant imagery only; nothing is invented when data is missing. */
function toFeaturedSlides(merchants: PublicMerchantSummary[]): FeaturedSlide[] {
  const slides: FeaturedSlide[] = []
  for (const m of merchants) {
    const offer = m.headline_offers[0]
    if (!m.main_image_url || !offer) continue
    const headline = offer.deal_label?.trim() || offer.title
    slides.push({
      merchantName: m.name,
      merchantSlug: m.slug,
      logoUrl: m.logo_url,
      imageUrl: m.main_image_url,
      href: merchantHref(m.slug, offer.id),
      headline,
      detail: offer.title !== headline ? offer.title : null,
    })
    if (slides.length === FEATURED_LIMIT) break
  }
  return slides
}

export function HomePage({ merchants, failed }: { merchants: PublicMerchantSummary[]; failed: boolean }) {
  return (
    <div className="eo-home min-h-screen font-sans">
      <HomeHeader />
      <main>
        <HomeHero />
        <BrandStrip merchants={merchants} />
        <NationalMerchants merchants={merchants} failed={failed} />
        <FeaturedSavings slides={toFeaturedSlides(merchants)} />
        <LocalMembership />
        <HowItWorks />
        <HomeTestimonials />
        <FinalCta />
        <HomeFaq />
      </main>
      <div id="home-footer" className="asignup-container">
        <Footer />
      </div>
      <StickyCta />
      <HomeTracking />
    </div>
  )
}
