import Image from "next/image"
import Link from "next/link"
import { ArrowLeft, ArrowRight, Check, Clock, Store } from "lucide-react"
import type { PublicMerchant, PublicMerchantSummary } from "@/lib/national/merchants"
import { BigBrandMerchantCard, MerchantLogo } from "@/components/national/big-brand-merchant-card"
import { MerchantOffers } from "@/components/national/merchant-offers"
import { SharedVisitTracker } from "@/components/national/shared-visit-tracker"

function SectionHeading({ id, title, children }: { id: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h2 id={id} className="text-balance text-xl font-bold tracking-tight text-[#20242B] sm:text-2xl">
        {title}
      </h2>
      {children}
      <span aria-hidden="true" className="mt-1.5 h-0.5 w-8 bg-[#DC3545]" />
    </div>
  )
}

export function MerchantDetail({
  merchant,
  signedIn,
  categoriesByOffer,
  recommendations,
  requestedOfferEnded = false,
  linkOnlyOfferIds = [],
}: {
  merchant: PublicMerchant
  signedIn: boolean
  /** Offers that redeem by link only; they get the one-tap "View offer" button for signed-in visitors. */
  linkOnlyOfferIds?: string[]
  categoriesByOffer: Record<string, string[]>
  recommendations: PublicMerchantSummary[]
  /** A shared or bookmarked ?offer= link points at an offer that is no longer live. */
  requestedOfferEnded?: boolean
}) {
  const count = merchant.offers.length

  return (
    <main className="min-h-screen w-full bg-[#F5F5F3] pb-16">
      <div className="mx-auto flex w-full max-w-5xl flex-col sm:px-6 sm:pt-6">
        <div className="relative aspect-[3/1] w-full overflow-hidden bg-[#F0F1F3] sm:aspect-[16/5] sm:rounded-lg">
          {merchant.main_image_url ? (
            <Image
              src={merchant.main_image_url}
              alt=""
              fill
              priority
              sizes="(max-width: 1024px) 100vw, 976px"
              className="object-cover"
            />
          ) : (
            <div aria-hidden="true" className="flex h-full w-full items-center justify-center">
              <Store className="h-10 w-10 text-gray-400" />
            </div>
          )}
          <Link
            href="/restaurants#big-brands"
            className="absolute left-3 top-3 inline-flex min-h-9 items-center gap-1 rounded-md bg-white/95 px-3 text-sm font-semibold text-[#20242B] shadow-sm hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#20242B]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Big chain offers
          </Link>
        </div>

        <header className="relative z-10 mx-4 -mt-8 flex flex-col gap-3 rounded-lg border border-gray-200/80 bg-white p-4 sm:mx-6 sm:-mt-12 sm:p-6">
          <div className="flex items-center gap-4">
            <MerchantLogo
              name={merchant.name}
              src={merchant.logo_url}
              sizes="80px"
              className="h-16 w-16 shrink-0 rounded-lg sm:h-20 sm:w-20"
            />
            <div className="flex min-w-0 flex-col gap-1">
              <h1 className="text-balance text-2xl font-bold leading-tight tracking-tight text-[#20242B] sm:text-3xl">
                {merchant.name}
              </h1>
              <p className="text-sm font-medium text-gray-600">
                {count > 0 ? `${count} ${count === 1 ? "offer" : "offers"} available` : "No offers available right now"}
              </p>
            </div>
          </div>
          {merchant.description && (
            <p className="text-pretty text-sm leading-relaxed text-gray-700 sm:text-base">{merchant.description}</p>
          )}
          <p className="flex items-center gap-1.5 text-sm font-semibold text-[#176B4D]">
            <Check className="h-4 w-4" aria-hidden="true" />
            Free with an EatinOut account
          </p>
        </header>

        <SharedVisitTracker merchantSlug={merchant.slug} liveOfferIds={merchant.offers.map((offer) => offer.id)} />

        <section aria-labelledby="offers-heading" className="flex flex-col gap-4 px-4 pt-8 sm:px-0">
          <SectionHeading id="offers-heading" title="Offers" />
          {requestedOfferEnded && (
            <div role="status" className="flex items-start gap-3 rounded-lg border border-[#20242B]/15 bg-white p-4">
              <Clock className="mt-0.5 h-5 w-5 shrink-0 text-[#176B4D]" aria-hidden="true" />
              <div className="flex flex-col gap-1">
                <p className="text-base font-bold text-[#20242B]">This offer has ended</p>
                <p className="text-pretty text-sm leading-relaxed text-gray-700">
                  {count > 0
                    ? `The offer you were sent is no longer available, but ${merchant.name} has ${count} other live ${count === 1 ? "offer" : "offers"} below.`
                    : recommendations.length > 0
                      ? `The offer you were sent is no longer available. Here are other big chain offers you can unlock free.`
                      : `The offer you were sent is no longer available.`}
                </p>
                {count === 0 && (
                  <Link
                    href={recommendations.length > 0 ? "#recommendations-heading" : "/restaurants#big-brands"}
                    className="inline-flex min-h-9 items-center gap-1 self-start text-sm font-semibold text-[#176B4D] underline-offset-4 hover:underline"
                  >
                    {recommendations.length > 0 ? "See live offers" : "Browse big chain offers"}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                )}
              </div>
            </div>
          )}
          {count > 0 ? (
            <MerchantOffers
              merchantSlug={merchant.slug}
              merchantName={merchant.name}
              offers={merchant.offers}
              signedIn={signedIn}
              categoriesByOffer={categoriesByOffer}
              linkOnlyOfferIds={linkOnlyOfferIds}
            />
          ) : (
            <p className="rounded-lg border border-gray-200/80 bg-white p-4 text-sm text-gray-700">
              {`${merchant.name} has no offers available right now. Check back soon.`}
            </p>
          )}
        </section>

        {recommendations.length > 0 && (
          <section aria-labelledby="recommendations-heading" className="flex flex-col gap-4 pt-10">
            <div className="px-4 sm:px-0">
              <SectionHeading id="recommendations-heading" title="More offers you might like">
                <p className="text-sm text-gray-600">Similar deals from other big chains.</p>
              </SectionHeading>
            </div>
            <ul className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 sm:grid sm:grid-cols-2 sm:gap-4 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-4">
              {recommendations.map((summary) => (
                <li
                  key={summary.id}
                  className="flex w-[78%] min-w-0 shrink-0 snap-start overflow-hidden rounded-lg border border-gray-200/70 bg-white transition-shadow hover:shadow-[0_6px_20px_-8px_rgba(32,36,43,0.25)] sm:w-auto"
                >
                  <BigBrandMerchantCard
                    merchant={summary}
                    variant="savings"
                    imageSizes="(max-width: 640px) 78vw, (max-width: 1024px) 50vw, 240px"
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  )
}
