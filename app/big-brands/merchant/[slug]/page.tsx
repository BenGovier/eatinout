import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft, Store } from "lucide-react"
import { getMerchantBySlug, MERCHANT_SLUG_PATTERN } from "@/lib/national/merchants"
import { MerchantLogo } from "@/components/national/big-brand-merchant-card"
import { MerchantOffers } from "@/components/national/merchant-offers"

export const dynamic = "force-dynamic"

type Props = { params: Promise<{ slug: string }> }

async function loadMerchant(slug: string) {
  if (!MERCHANT_SLUG_PATTERN.test(slug)) notFound()
  const merchant = await getMerchantBySlug(slug)
  if (!merchant) notFound()
  return merchant
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  if (!MERCHANT_SLUG_PATTERN.test(slug)) return {}
  const merchant = await getMerchantBySlug(slug).catch(() => null)
  if (!merchant) return { title: "Big Brands | Eatinout" }

  const count = merchant.offers.length
  const title = `${merchant.name} offers | Eatinout`
  const description =
    merchant.description?.slice(0, 155) ??
    (count > 0
      ? `${count} ${merchant.name} ${count === 1 ? "offer" : "offers"} available free with an Eatinout account.`
      : `${merchant.name} offers on Eatinout.`)

  return {
    title,
    description,
    alternates: { canonical: `/big-brands/merchant/${merchant.slug}` },
    openGraph: {
      title,
      description,
      type: "website",
      ...(merchant.main_image_url ? { images: [{ url: merchant.main_image_url }] } : {}),
    },
  }
}

export default async function MerchantPage({ params }: Props) {
  const { slug } = await params
  const merchant = await loadMerchant(slug)
  const count = merchant.offers.length

  return (
    <main className="mx-auto min-h-screen w-full max-w-2xl bg-white pb-12">
      <div className="relative aspect-[16/9] w-full bg-gray-100">
        {merchant.main_image_url ? (
          <Image
            src={merchant.main_image_url}
            alt=""
            fill
            priority
            sizes="(max-width: 672px) 100vw, 672px"
            className="object-cover"
          />
        ) : (
          <div aria-hidden="true" className="flex h-full w-full items-center justify-center bg-[#DC3545]/5">
            <Store className="h-10 w-10 text-[#DC3545]/40" />
          </div>
        )}
        <Link
          href="/restaurants#big-brands"
          className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-white/95 px-3 py-1.5 text-sm font-semibold text-gray-900 shadow-sm"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Big Brands
        </Link>
        <MerchantLogo name={merchant.name} src={merchant.logo_url} className="absolute -bottom-8 left-4 h-16 w-16 rounded-2xl" />
      </div>

      <header className="flex flex-col gap-2 px-4 pt-11">
        <h1 className="text-balance text-2xl font-extrabold text-gray-900">{merchant.name}</h1>
        <p className="text-sm font-semibold text-gray-600">
          {count > 0 ? `${count} ${count === 1 ? "offer" : "offers"} available` : "No offers available right now"}
          {" · Free account to claim"}
        </p>
        {merchant.description && <p className="text-pretty text-sm leading-relaxed text-gray-700">{merchant.description}</p>}
      </header>

      <section aria-labelledby="offers-heading" className="flex flex-col gap-3 px-4 pt-6">
        <h2 id="offers-heading" className="text-lg font-extrabold text-gray-900">
          Offers
        </h2>
        {count > 0 ? (
          <MerchantOffers merchantSlug={merchant.slug} merchantName={merchant.name} offers={merchant.offers} />
        ) : (
          <p className="rounded-2xl border border-gray-100 bg-gray-50 p-4 text-sm text-gray-700">
            {`${merchant.name} has no offers available right now. Check back soon.`}
          </p>
        )}
      </section>
    </main>
  )
}
