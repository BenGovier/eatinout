import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { HOME_ROUTES } from "@/components/homepage/routes"

// React 18 does not know the camelCase prop; the lowercase attribute is passed through as-is.

export function HomeHero() {
  return (
    <section aria-labelledby="hero-heading" className="relative isolate overflow-hidden bg-[var(--eo-ink)]">
      <picture>
        <source
          media="(min-width: 768px)"
          srcSet="/images/homepage/hero/hero-desktop-small.webp 960w, /images/homepage/hero/hero-desktop.webp 1600w"
          sizes="100vw"
          width={1600}
          height={900}
        />
        <img
          src="/images/homepage/hero/hero-mobile.webp"
          srcSet="/images/homepage/hero/hero-mobile-small.webp 480w, /images/homepage/hero/hero-mobile.webp 720w"
          sizes="100vw"
          width={720}
          height={900}
          alt="Friends laughing over dinner and drinks at a candle-lit restaurant table"
          decoding="async"
          fetchPriority="high"
          className="eo-hero-img absolute inset-0 -z-20 h-full w-full object-cover object-[center_30%] md:object-[70%_center]"
        />
      </picture>
      <div aria-hidden="true" className="eo-hero-overlay absolute inset-0 -z-10" />

      <div className="mx-auto flex h-[500px] max-w-[1200px] flex-col justify-end px-4 pb-8 sm:h-[520px] md:h-[540px] md:justify-center md:px-6 md:pb-0 lg:h-[560px] lg:px-8">
        <div className="max-w-[560px]">
          <h1
            id="hero-heading"
            className="text-[2.5rem] font-black leading-[1.02] tracking-tight text-[var(--eo-white)] sm:text-5xl lg:text-[4rem]"
          >
            <span className="eo-line block overflow-hidden pb-1">
              <span>Eat out more.</span>
            </span>
            <span className="eo-line block overflow-hidden pb-2">
              <span className="eo-underline">Spend less.</span>
            </span>
          </h1>

          <p
            className="eo-fade mt-3 max-w-[30rem] text-pretty text-base leading-relaxed text-[var(--eo-white-90)] md:mt-4 md:text-lg"
            style={{ ["--eo-delay" as string]: "260ms" }}
          >
            Free offers from your favourite restaurant brands, plus even more savings at local restaurants.
          </p>

          <div id="hero-cta" className="mt-5 flex flex-col gap-3 sm:flex-row md:mt-7">
            <Link
              href={HOME_ROUTES.national}
              data-home-event="home_national_cta_click"
              data-home-location="hero"
              className="eo-btn eo-fade inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[var(--eo-red)] px-7 text-base font-bold text-[var(--eo-white)] hover:bg-[var(--eo-red-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--eo-white)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--eo-ink)]"
              style={{ ["--eo-delay" as string]: "380ms" }}
            >
              Explore free offers
              <ArrowRight className="eo-arrow h-5 w-5" aria-hidden="true" />
            </Link>
            <Link
              href={HOME_ROUTES.local}
              data-home-event="home_local_cta_click"
              data-home-location="hero"
              className="eo-btn eo-fade inline-flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-[var(--eo-white-80)] px-7 text-base font-bold text-[var(--eo-white)] hover:border-[var(--eo-white)] hover:bg-[var(--eo-white-10)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--eo-white)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--eo-ink)]"
              style={{ ["--eo-delay" as string]: "460ms" }}
            >
              Discover local savings
              <ArrowRight className="eo-arrow h-5 w-5" aria-hidden="true" />
            </Link>
          </div>

          <p
            className="eo-fade mt-4 text-sm font-medium text-[var(--eo-white-80)]"
            style={{ ["--eo-delay" as string]: "540ms" }}
          >
            Free national offers. No subscription required.
          </p>
        </div>
      </div>
    </section>
  )
}
