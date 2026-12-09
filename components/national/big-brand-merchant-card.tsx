import Image from "next/image"
import Link from "next/link"
import { ArrowRight, Store } from "lucide-react"
import type { PublicMerchantSummary } from "@/lib/national/merchants"

export function merchantHref(slug: string, offerId?: string) {
  const base = `/big-brands/merchant/${encodeURIComponent(slug)}`
  return offerId ? `${base}?offer=${encodeURIComponent(offerId)}#offer-${offerId}` : base
}

export function MerchantLogo({ name, src, className }: { name: string; src: string | null; className: string }) {
  return (
    <div className={`relative shrink-0 overflow-hidden border border-gray-100 bg-white shadow-sm ${className}`}>
      {src ? (
        <Image src={src} alt={`${name} logo`} fill sizes="64px" className="object-contain p-1" />
      ) : (
        <span aria-hidden="true" className="flex h-full w-full items-center justify-center text-base font-extrabold text-gray-700">
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
    </div>
  )
}

/** Fixed-height card: two headline slots are always reserved so 1 and 50 offers render the same height. */
export function BigBrandMerchantCard({ merchant }: { merchant: PublicMerchantSummary }) {
  const count = merchant.live_offer_count
  const slots = [merchant.headline_offers[0] ?? null, merchant.headline_offers[1] ?? null]

  return (
    <Link
      href={merchantHref(merchant.slug)}
      data-merchant-slug={merchant.slug}
      className="flex h-full w-full flex-col rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC3545] focus-visible:ring-offset-2"
      aria-label={`${merchant.name}: ${count} ${count === 1 ? "offer" : "offers"}. View all offers`}
    >
      <div className="relative aspect-[16/9] w-full bg-gray-100">
        {merchant.main_image_url ? (
          <Image src={merchant.main_image_url} alt="" fill sizes="(max-width: 640px) 82vw, 320px" className="object-cover" />
        ) : (
          <div aria-hidden="true" className="flex h-full w-full items-center justify-center bg-[#DC3545]/5">
            <Store className="h-8 w-8 text-[#DC3545]/40" />
          </div>
        )}
        <MerchantLogo
          name={merchant.name}
          src={merchant.logo_url}
          className="absolute -bottom-6 left-3 h-14 w-14 rounded-xl"
        />
      </div>

      <div className="flex flex-1 flex-col px-3 pb-3 pt-8">
        <div className="flex items-baseline justify-between gap-2">
          <p className="truncate text-base font-extrabold text-gray-900">{merchant.name}</p>
          <p className="shrink-0 text-xs font-semibold text-gray-600">
            {count} {count === 1 ? "offer" : "offers"}
          </p>
        </div>

        <ul className="mt-2 flex flex-col gap-1.5">
          {slots.map((offer, i) => (
            <li
              key={offer?.id ?? `empty-${i}`}
              aria-hidden={offer ? undefined : true}
              className={`h-9 truncate rounded-lg px-2.5 text-sm font-semibold leading-9 ${
                offer ? "bg-[#DC3545]/5 text-gray-900" : "invisible"
              }`}
            >
              {offer?.title ?? "\u00a0"}
            </li>
          ))}
        </ul>

        <span className="mt-3 inline-flex items-center justify-center gap-1 rounded-full bg-[#DC3545] px-3 py-2 text-sm font-bold text-white">
          View all offers
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
    </Link>
  )
}
