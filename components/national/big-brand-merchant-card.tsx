import Image from "next/image"
import Link from "next/link"
import { ArrowRight, Store, Tag } from "lucide-react"
import type { PublicMerchantSummary } from "@/lib/national/merchants"
import { MerchantLogoMark } from "@/components/national/merchant-logo-mark"

export function merchantHref(slug: string, offerId?: string) {
  const base = `/big-brands/merchant/${encodeURIComponent(slug)}`
  return offerId ? `${base}?offer=${encodeURIComponent(offerId)}#offer-${offerId}` : base
}

export function MerchantLogo({
  name,
  src,
  className,
  sizes,
}: {
  name: string
  src: string | null
  className: string
  sizes?: string
}) {
  return <MerchantLogoMark name={name} src={src} className={className} sizes={sizes} shadow />
}

/** Fixed-height card: two headline slots are always reserved so 1 and 50 offers render the same height. */
export function BigBrandMerchantCard({
  merchant,
  matching = false,
  imageSizes = "(max-width: 640px) 82vw, 320px",
  variant = "default",
}: {
  merchant: PublicMerchantSummary
  /** The count and headlines describe filtered results rather than every live offer. */
  matching?: boolean
  imageSizes?: string
  /** "savings" is the neutral /restaurants styling; "default" keeps the brand-red look used elsewhere. */
  variant?: "default" | "savings"
}) {
  const count = merchant.live_offer_count
  const slots = [merchant.headline_offers[0] ?? null, merchant.headline_offers[1] ?? null]
  const countLabel = `${count} ${matching ? "matching " : ""}${count === 1 ? "offer" : "offers"}`

  if (variant === "savings") {
    return (
      <Link
        href={merchantHref(merchant.slug, matching && count === 1 ? merchant.headline_offers[0]?.id : undefined)}
        data-merchant-slug={merchant.slug}
        className="group flex h-full w-full flex-col rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#20242B] focus-visible:ring-offset-2"
        aria-label={`${merchant.name}: ${countLabel}. View all offers`}
      >
        <div className="relative aspect-[16/9] w-full bg-[#F0F1F3]">
          {merchant.main_image_url ? (
            <div className="merchant-card-media absolute inset-0 overflow-hidden">
              <Image src={merchant.main_image_url} alt="" fill sizes={imageSizes} className="object-cover" />
            </div>
          ) : (
            <div aria-hidden="true" className="flex h-full w-full items-center justify-center">
              <Store className="h-8 w-8 text-gray-400" />
            </div>
          )}
          <MerchantLogo
            name={merchant.name}
            src={merchant.logo_url}
            sizes="64px"
            className="absolute -bottom-5 left-4 h-16 w-16 rounded-lg"
          />
        </div>

        <div className="flex flex-1 flex-col px-4 pb-4 pt-8">
          <div className="flex items-baseline justify-between gap-3">
            <p className="truncate text-base font-semibold tracking-tight text-[#20242B]">{merchant.name}</p>
            <p className="shrink-0 text-xs font-medium tabular-nums text-gray-500">{countLabel}</p>
          </div>

          <ul className="mt-3 flex flex-col border-t border-gray-100">
            {slots.map((offer, i) => (
              <li
                key={offer?.id ?? `empty-${i}`}
                aria-hidden={offer ? undefined : true}
                className={`flex h-10 items-center gap-2 border-b border-gray-100 text-sm font-semibold ${
                  offer ? "text-[#176B4D]" : "invisible"
                }`}
              >
                <Tag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{offer?.title ?? "\u00a0"}</span>
              </li>
            ))}
          </ul>

          <span className="mt-4 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-[#20242B] px-3 text-sm font-semibold text-white transition-colors group-hover:bg-black">
            View all offers
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
      </Link>
    )
  }

  return (
    <Link
      href={merchantHref(merchant.slug, matching && count === 1 ? merchant.headline_offers[0]?.id : undefined)}
      data-merchant-slug={merchant.slug}
      className="flex h-full w-full flex-col rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC3545] focus-visible:ring-offset-2"
      aria-label={`${merchant.name}: ${countLabel}. View all offers`}
    >
      <div className="relative aspect-[16/9] w-full bg-gray-100">
        {merchant.main_image_url ? (
          <div className="merchant-card-media absolute inset-0 overflow-hidden">
            <Image src={merchant.main_image_url} alt="" fill sizes={imageSizes} className="object-cover" />
          </div>
        ) : (
          <div aria-hidden="true" className="flex h-full w-full items-center justify-center bg-[#DC3545]/5">
            <Store className="h-8 w-8 text-[#DC3545]/40" />
          </div>
        )}
        <MerchantLogo
          name={merchant.name}
          src={merchant.logo_url}
          sizes="72px"
          className="absolute -bottom-6 left-3 h-[72px] w-[72px] rounded-xl"
        />
      </div>

      <div className="flex flex-1 flex-col px-3 pb-3 pt-8">
        <div className="flex items-baseline justify-between gap-2">
          <p className="truncate text-base font-extrabold text-gray-900">{merchant.name}</p>
          <p className="shrink-0 text-xs font-semibold text-gray-600">{countLabel}</p>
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
