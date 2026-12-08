import Image from "next/image"
import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { distinctDealLabel, type PublicBigBrandOffer } from "@/lib/national/public-offer"

function BrandLogo({ name, src, size }: { name: string; src: string; size: "sm" | "md" }) {
  const box = size === "md" ? "h-12 w-12 rounded-xl" : "h-10 w-10 rounded-lg"
  return (
    <div className={`relative ${box} shrink-0 overflow-hidden border border-gray-100 bg-white`}>
      <Image src={src} alt={`${name} logo`} fill sizes="48px" className="object-contain p-1" />
    </div>
  )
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

  if (offer.offer_image_url) {
    return (
      <Link href={`/big-brands/${offer.id}`} className={linkClass} aria-label={`${offer.brand.name}: ${offer.title}. Get offer`}>
        <div className="relative aspect-video w-full bg-gray-100">
          <Image src={offer.offer_image_url} alt="" fill sizes="320px" className="object-cover" />
          {dealLabel && (
            <span className="absolute left-3 top-3 rounded-md bg-[#DC3545] px-2 py-1 text-xs font-bold text-white">
              {dealLabel}
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col p-3">
          <div className="flex items-center gap-3">
            <BrandLogo name={offer.brand.name} src={offer.brand.logo_url} size="sm" />
            <div className="min-w-0">
              <p className="line-clamp-2 text-sm font-bold leading-snug text-gray-900">{offer.title}</p>
              <p className="truncate text-xs text-gray-500">{offer.brand.name}</p>
            </div>
          </div>
          <CardFooter />
        </div>
      </Link>
    )
  }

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
