import Link from "next/link"
import type { PublicMerchantSummary } from "@/lib/national/merchants"
import { MerchantLogoMark } from "@/components/national/merchant-logo-mark"
import { merchantHref } from "@/components/national/big-brand-merchant-card"
import { BrandMarquee } from "@/components/homepage/brand-marquee"

const MARQUEE_MIN = 6

function LogoLink({ merchant, hidden = false }: { merchant: PublicMerchantSummary; hidden?: boolean }) {
  return (
    <Link
      href={merchantHref(merchant.slug)}
      data-merchant-slug={merchant.slug}
      tabIndex={hidden ? -1 : undefined}
      aria-label={hidden ? undefined : `${merchant.name} offers`}
      className="flex min-h-11 shrink-0 items-center justify-center rounded-2xl p-1 transition-transform duration-200 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--eo-red)] motion-reduce:hover:scale-100"
    >
      <MerchantLogoMark name={merchant.name} src={merchant.logo_url} sizes="72px" className="h-16 w-16 rounded-2xl md:h-[72px] md:w-[72px]" />
    </Link>
  )
}

/** Only merchants with an approved logo and at least one live offer reach this list. */
export function BrandStrip({ merchants }: { merchants: PublicMerchantSummary[] }) {
  const withLogos = merchants.filter((m) => m.logo_url)
  if (withLogos.length === 0) return null

  const useMarquee = withLogos.length >= MARQUEE_MIN

  return (
    <section
      aria-labelledby="brands-heading"
      data-home-section="brand_strip"
      className="border-b border-[var(--eo-line)] bg-[var(--eo-cream)] py-5 md:py-7"
    >
      <div className="mx-auto max-w-[1200px] px-4 md:px-6 lg:px-8">
        <h2
          id="brands-heading"
          className="flex items-center gap-4 text-xs font-bold uppercase tracking-[0.2em] text-[var(--eo-muted)] before:h-px before:flex-1 before:bg-[var(--eo-line)] after:h-px after:flex-1 after:bg-[var(--eo-line)]"
        >
          <span className="shrink-0">Featured brands on EatinOut</span>
        </h2>
      </div>

      {/* Mobile and tablet: native touch scrolling, no automatic movement */}
      <ul className="eo-scroller mt-4 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-4 px-4 md:px-6 lg:hidden">
        {withLogos.map((m) => (
          <li key={m.id} className="snap-start">
            <LogoLink merchant={m} />
          </li>
        ))}
      </ul>

      {/* Desktop */}
      <div className="mx-auto mt-5 hidden max-w-[1200px] px-8 lg:block">
        {useMarquee ? (
          <BrandMarquee count={withLogos.length}>
            <ul className="flex shrink-0 gap-8 pr-8">
              {withLogos.map((m) => (
                <li key={m.id}>
                  <LogoLink merchant={m} />
                </li>
              ))}
            </ul>
            <ul className="eo-marquee-copy flex shrink-0 gap-8 pr-8" aria-hidden="true">
              {withLogos.map((m) => (
                <li key={m.id}>
                  <LogoLink merchant={m} hidden />
                </li>
              ))}
            </ul>
          </BrandMarquee>
        ) : (
          <ul className="flex flex-wrap justify-center gap-8">
            {withLogos.map((m) => (
              <li key={m.id}>
                <LogoLink merchant={m} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
