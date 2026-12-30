import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { BrandGrid } from "@/components/dish25/brand-grid"
import { DISH25_ROUTES, merchantHref } from "@/components/dish25/campaign"
import type { Dish25Brand, Dish25Highlight } from "@/components/dish25/national-selection"

export function NationalBrands({ brands, highlights }: { brands: Dish25Brand[]; highlights: Dish25Highlight[] }) {
  return (
    <section className="d25-national" aria-labelledby="d25-national-title" data-home-section="dish25_national">
      <div className="d25-container">
        <p className="d25-eyebrow d25-eyebrow--red">Free with an account</p>
        <h2 id="d25-national-title" className="d25-h2">
          Big names. <em>Free offers.</em>
        </h2>

        {brands.length > 0 && <BrandGrid brands={brands} />}

        {highlights.length > 0 && (
          <ul className="d25-highlights" aria-label="Current big chain offers">
            {highlights.map((offer) => (
              <li key={offer.id}>
                <Link
                  href={merchantHref(offer.brandSlug)}
                  className="d25-highlight"
                  data-merchant-slug={offer.brandSlug}
                  aria-label={`${offer.dealLabel} at ${offer.brandName}. ${offer.title}. View offer`}
                >
                  <span className="d25-highlight-media">
                    <img src={offer.imageUrl} alt="" width={240} height={180} loading="lazy" decoding="async" />
                  </span>
                  <span className="d25-highlight-body">
                    <span className="d25-highlight-brand">{offer.brandName}</span>
                    <span className="d25-highlight-deal">{offer.dealLabel}</span>
                    <span className="d25-highlight-title">{offer.title}</span>
                    {offer.restrictions && <span className="d25-highlight-terms">{offer.restrictions}</span>}
                    <span className="d25-highlight-cta">
                      View offer
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <div className="d25-free-cta" data-d25-avoid>
          <p className="d25-free-note">No paid membership needed.</p>
          <Link
            href={DISH25_ROUTES.free}
            className="d25-btn d25-btn--outline d25-btn--block"
            data-home-event="dish25_free_click"
            data-home-location="national"
          >
            Create a free account
          </Link>
          <Link
            href={DISH25_ROUTES.chains}
            className="d25-textlink"
            data-home-event="dish25_chains_click"
            data-home-location="national"
          >
            Browse all big chain offers
          </Link>
        </div>
      </div>
    </section>
  )
}
