import { notFound, permanentRedirect } from "next/navigation"
import { getMerchantSlugForOffer } from "@/lib/national/merchants"
import { OFFER_ID_PATTERN } from "@/lib/national/public-offer-rules"

export const dynamic = "force-dynamic"

/** Legacy per-offer URLs now live on the merchant page, with the selected offer highlighted. */
export default async function LegacyOfferPage({ params }: { params: Promise<{ offerId: string }> }) {
  const { offerId } = await params
  if (!OFFER_ID_PATTERN.test(offerId)) notFound()

  const slug = await getMerchantSlugForOffer(offerId)
  if (!slug) notFound()

  permanentRedirect(`/big-brands/merchant/${encodeURIComponent(slug)}?offer=${encodeURIComponent(offerId)}#offer-${offerId}`)
}
