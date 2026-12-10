import Link from "next/link"
import { ArrowRight, Tag } from "lucide-react"
import type { PublicMerchantSummary } from "@/lib/national/merchants"
import { BigBrandMerchantCard } from "@/components/national/big-brand-merchant-card"
import { HOME_ROUTES } from "@/components/homepage/routes"

const HOME_CARD_LIMIT = 8

export function NationalMerchants({ merchants, failed }: { merchants: PublicMerchantSummary[]; failed: boolean }) {
  const shown = merchants.slice(0, HOME_CARD_LIMIT)

  return (
    <section
      id="national-offers"
      aria-labelledby="national-heading"
      data-home-section="national_cards"
      className="bg-[var(--eo-cream)] py-10 md:py-14"
    >
      <div className="mx-auto max-w-[1200px] px-4 md:px-6 lg:px-8">
        <div className="eo-reveal flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 id="national-heading" className="text-balance text-3xl font-black tracking-tight text-[var(--eo-ink)] md:text-4xl">
              Big brands. Big savings.
            </h2>
            <p className="mt-2 text-base leading-relaxed text-[var(--eo-muted)]">
              Enjoy free offers from national restaurants. No subscription required.
            </p>
          </div>
          {shown.length > 0 && (
            <Link
              href={HOME_ROUTES.national}
              data-home-event="home_national_cta_click"
              data-home-location="national_cards_header"
              className="hidden min-h-11 items-center gap-1.5 text-sm font-bold text-[var(--eo-red)] md:inline-flex"
            >
              See all national offers
              <ArrowRight className="eo-arrow h-4 w-4" aria-hidden="true" />
            </Link>
          )}
        </div>

        {shown.length === 0 ? (
          <div className="mt-6 flex items-center gap-4 rounded-2xl bg-[var(--eo-white)] p-5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--eo-pink)]">
              <Tag className="h-5 w-5 text-[var(--eo-red)]" aria-hidden="true" />
            </span>
            <p className="text-sm font-semibold leading-relaxed text-[var(--eo-ink)]">
              {failed
                ? "National offers are unavailable right now. Please check back shortly."
                : "New national offers are on their way. In the meantime, discover local savings near you."}
            </p>
          </div>
        ) : (
          <ul className="eo-scroller -mx-4 mt-6 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-4 pt-1 md:-mx-6 md:scroll-px-6 md:px-6 lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0 lg:pb-0">
            {shown.map((merchant) => (
              <li
                key={merchant.id}
                className="eo-card flex w-[82%] max-w-[300px] shrink-0 snap-start overflow-hidden rounded-2xl bg-[var(--eo-white)] shadow-[0_1px_2px_rgba(25,23,20,0.08)] md:w-[46%] lg:w-auto lg:max-w-none"
              >
                <BigBrandMerchantCard merchant={merchant} />
              </li>
            ))}
          </ul>
        )}

        {shown.length > 0 && (
          <Link
            href={HOME_ROUTES.national}
            data-home-event="home_national_cta_click"
            data-home-location="national_cards_footer"
            className="eo-btn mt-4 flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-[var(--eo-ink)] text-base font-bold text-[var(--eo-ink)] hover:bg-[var(--eo-ink)] hover:text-[var(--eo-white)] md:hidden"
          >
            See all national offers
            <ArrowRight className="eo-arrow h-5 w-5" aria-hidden="true" />
          </Link>
        )}
      </div>
    </section>
  )
}
