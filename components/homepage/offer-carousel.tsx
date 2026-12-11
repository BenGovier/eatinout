"use client"

import Link from "next/link"
import { useRef } from "react"
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react"
import type { FeaturedOffer } from "@/lib/national/merchants"

function merchantHref(slug: string) {
  return `/big-brands/merchant/${encodeURIComponent(slug)}`
}

/** Live offers only, straight from the published catalogue; the section disappears when none have imagery. */
export function OfferCarousel({ offers }: { offers: FeaturedOffer[] }) {
  const trackRef = useRef<HTMLUListElement>(null)

  if (offers.length === 0) return null

  const step = (direction: 1 | -1) => {
    const track = trackRef.current
    if (!track) return
    const card = track.querySelector<HTMLElement>(".eo-offer")
    const distance = card ? card.offsetWidth + 14 : track.clientWidth * 0.8
    track.scrollBy({ left: direction * distance, behavior: "smooth" })
  }

  return (
    <section aria-labelledby="offers-heading" data-home-section="offers" className="eo-offers" data-reveal>
      <div className="eo-container eo-offers-head">
        <h2 id="offers-heading">Good food. Better prices.</h2>
        <div className="eo-offers-nav">
          <button type="button" onClick={() => step(-1)} aria-label="Previous offers">
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => step(1)} aria-label="Next offers">
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>
      <ul ref={trackRef} className="eo-offer-track eo-scroller" aria-label="Live big chain offers">
        {offers.map((offer) => (
          <li key={offer.id} className="eo-offer">
            <Link
              href={merchantHref(offer.brand.slug)}
              data-merchant-slug={offer.brand.slug}
              className="eo-offer-link"
              aria-label={`${offer.deal_label} at ${offer.brand.name}. ${offer.title}. Get offer`}
            >
              <div className="eo-offer-media">
                <img src={offer.image_url} alt="" width={800} height={450} loading="lazy" decoding="async" />
                {offer.brand.logo_url && (
                  <img className="eo-offer-logo" src={offer.brand.logo_url} alt="" width={48} height={48} loading="lazy" />
                )}
              </div>
              <div className="eo-offer-body">
                <p className="eo-offer-deal">{offer.deal_label}</p>
                <p className="eo-offer-title">{offer.title}</p>
                <p className="eo-offer-foot">
                  <span className="eo-offer-brand">{offer.brand.name}</span>
                  <span className="eo-offer-cta">
                    Get offer
                    <ArrowRight className="eo-arrow h-4 w-4" aria-hidden="true" />
                  </span>
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
