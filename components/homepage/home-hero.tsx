import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { HOME_ROUTES } from "@/components/homepage/routes"
import { LogoShowcase, type ShowcaseBrand } from "@/components/homepage/logo-showcase"

export function HomeHero({ brands, brandNames }: { brands: ShowcaseBrand[]; brandNames: string[] }) {
  return (
    <section aria-labelledby="hero-heading" data-home-section="hero" className="eo-hero">
      <h1 id="hero-heading" className="text-balance eo-enter" style={{ ["--eo-enter" as string]: 0 }}>
        Restaurant offers
        <br />
        and <span>discounts.</span>
      </h1>
      <p className="eo-intro eo-enter" style={{ ["--eo-enter" as string]: 1 }}>
        Big chains. Local independents.
        <br className="eo-mobile-break" /> All in one place.
      </p>
      {brands.length > 0 && (
        <p className="eo-logo-caption eo-enter" style={{ ["--eo-enter" as string]: 2 }}>
          Big names. Smaller bills.
        </p>
      )}
      <div className="eo-enter" style={{ ["--eo-enter" as string]: 2 }}>
        <LogoShowcase brands={brands} brandNames={brandNames} />
      </div>
      <Link
        href={HOME_ROUTES.national}
        data-home-event="home_national_cta_click"
        data-home-location="hero"
        className="eo-btn eo-hero-cta eo-enter"
        style={{ ["--eo-enter" as string]: 3 }}
      >
        Explore free offers
        <ArrowRight className="eo-arrow h-5 w-5" aria-hidden="true" />
      </Link>
      <p className="eo-reassurance eo-enter" style={{ ["--eo-enter" as string]: 3 }}>
        <span aria-hidden="true">{"\u2713"}</span>
        Big chain offers. No subscription needed.
      </p>
    </section>
  )
}
