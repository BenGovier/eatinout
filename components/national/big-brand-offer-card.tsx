import Link from "next/link"
import { MerchantLogoMark } from "@/components/national/merchant-logo-mark"
import { ArrowRight } from "lucide-react"
import { distinctDealLabel, type PublicBigBrandOffer } from "@/lib/national/public-offer"

function BrandLogo({ name, src, size }: { name: string; src: string; size: "sm" | "md" }) {
  const box = size === "md" ? "h-12 w-12 rounded-xl" : "h-10 w-10 rounded-lg"
  return <MerchantLogoMark name={name} src={src} className={box} sizes="48px" />
}

/** Marks national deals as free, so they never read as paid local membership offers. */
export function FreeDealMarker() {
  return (
    <span className="inline-flex items-center rounded-full border border-gray-200 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-600">
      Free · No membership
    </span>
  )
}

function CardFooter() {
  return (
    <div className="mt-auto flex items-center justify-between gap-2 pt-3">
      <FreeDealMarker />
      <span className="inline-flex items-center gap-1 rounded-full bg-[#DC3545] px-3 py-1.5 text-xs font-bold text-white">
        Get offer
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
    </div>
  )
}

export function BigBrandOfferCard({ offer }: { offer: PublicBigBrandOffer }) {
  const dealLabel = distinctDealLabel(offer.title, offer.deal_label)
  const linkClass =
    "flex h-full flex-col rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC3545] focus-visible:ring-offset-2"

  // Individual offer images are never shown; historical values stay stored but unused.
  return (
    <Link href={`/big-brands/${offer.id}`} className={linkClass} aria-label={`${offer.brand.name}: ${offer.title}. Get offer`}>
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-center gap-3">
          <BrandLogo name={offer.brand.name} src={offer.brand.logo_url} size="md" />
          <p className="min-w-0 truncate text-sm font-semibold text-gray-700">{offer.brand.name}</p>
        </div>
        <p className="mt-3 line-clamp-3 text-pretty text-lg font-extrabold leading-snug text-gray-900">{offer.title}</p>
        {dealLabel && (
          <span className="mt-2 self-start rounded-md bg-[#DC3545]/10 px-2 py-0.5 text-xs font-bold text-[#a71d2a]">
            {dealLabel}
          </span>
        )}
        <CardFooter />
      </div>
    </Link>
  )
}
