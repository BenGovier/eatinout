import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { BrandGrid } from "@/components/dish25/brand-grid"
import { DISH25_ROUTES, merchantHref } from "@/components/dish25/campaign"
import type { Dish25Brand, Dish25Highlight } from "@/components/dish25/national-selection"

export function NationalBrands({ brands, highlights }: { brands: Dish25Brand[]; highlights: Dish25Highlight[] }) {
  return (
    <section
      id="d25-national"
      className="d25-national"
      aria-labelledby="d25-national-title"
      data-home-section="dish25_national"
    >
      <div className="d25-container">
        <h2 id="d25-national-title" className="d25-h2 d25-h2--stacked">
          Big brands. <em>Free restaurant offers.</em>
        </h2>
        <p className="d25-section-lede">Create a free account. No subscription required.</p>

        {brands.length > 0 && <BrandGrid brands={brands} />}

        <div className="d25-free-cta" data-d25-avoid>
          <Link
            href={DISH25_ROUTES.free}
            className="d25-btn d25-btn--outline d25-btn--block"
            data-home-event="dish25_free_click"
            data-home-location="national"
          >
            Create a free account
          </Link>
        </div>
      </div>

      {highlights.length > 0 && (
        <div className="d25-carousel-wrap">
          <ul className="d25-carousel" aria-label="Current big chain offers">
            {highlights.map((offer) => (
              <li key={offer.id} className="d25-carousel-item">
                <Link
                  href={merchantHref(offer.brandSlug)}
                  className="d25-offer-card"
                  data-merchant-slug={offer.brandSlug}
                  aria-label={`${offer.brandName}: ${offer.title}. View offer`}
                >
                  <span className="d25-offer-media">
                    <img src={offer.imageUrl} alt="" width={480} height={360} loading="lazy" decoding="async" />
                    {offer.brandLogoUrl && (
                      <span className="d25-offer-logo">
                        <img src={offer.brandLogoUrl} alt="" width={96} height={96} loading="lazy" decoding="async" />
                      </span>
                    )}
                  </span>
                  <span className="d25-offer-body">
                    <span className="d25-offer-brand">{offer.brandName}</span>
                    <span className="d25-offer-title">{offer.title}</span>
                    {offer.restrictions && <span className="d25-offer-terms">{offer.restrictions}</span>}
                    <span className="d25-offer-cta">
                      View offer
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="d25-container">
        <Link
          href={DISH25_ROUTES.chains}
          className="d25-textlink d25-textlink--center"
          data-home-event="dish25_chains_click"
          data-home-location="national"
        >
          Browse all big chain offers
        </Link>
      </div>
    </section>
  )
}
