import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { HOME_ROUTES } from "@/components/homepage/routes"

export function FinalCta() {
  return (
    <section id="final-cta" aria-labelledby="final-heading" className="relative isolate overflow-hidden bg-[var(--eo-ink)]">
      <picture>
        <source media="(min-width: 768px)" srcSet="/images/homepage/hero/final-cta-desktop.webp" width={1600} height={700} />
        <img
          src="/images/homepage/hero/final-cta-mobile.webp"
          alt=""
          loading="lazy"
          decoding="async"
          width={720}
          height={900}
          className="absolute inset-0 -z-20 h-full w-full object-cover md:object-right"
        />
      </picture>
      <div aria-hidden="true" className="eo-hero-overlay absolute inset-0 -z-10" />

      <div className="eo-reveal mx-auto flex min-h-[420px] max-w-[1200px] flex-col justify-end px-4 pb-10 pt-24 md:min-h-[420px] md:justify-center md:px-6 md:py-14 lg:px-8">
        <div className="max-w-[520px]">
          <h2 id="final-heading" className="text-balance text-4xl font-black leading-[1.05] tracking-tight text-[var(--eo-white)] md:text-5xl">
            Your next meal out starts here.
          </h2>
          <p className="mt-3 text-base leading-relaxed text-[var(--eo-white-90)] md:text-lg">
            Create a free account for national offers and discover more savings at local restaurants.
          </p>
          <Link
            href={HOME_ROUTES.freeSignup}
            data-home-event="home_registration_start"
            data-home-location="final_cta"
            className="eo-btn mt-6 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-[var(--eo-red)] px-8 text-base font-bold text-[var(--eo-white)] hover:bg-[var(--eo-red-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--eo-white)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--eo-ink)] sm:w-auto"
          >
            Create a free account
            <ArrowRight className="eo-arrow h-5 w-5" aria-hidden="true" />
          </Link>
          <p className="mt-3 text-sm font-medium text-[var(--eo-white-80)]">Free national offers. No subscription required.</p>
        </div>
      </div>
    </section>
  )
}
