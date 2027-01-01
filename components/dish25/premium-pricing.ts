import Stripe from "stripe"
import { DISH25_CODE } from "@/components/dish25/campaign"

export type Dish25Pricing = {
  regular: string
  discounted: string
  percentOff: number
  /** Built only from the coupon's configured duration, e.g. "for your first 3 months". */
  duration: string | null
}

const formatter = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" })
const gbp = (pence: number) => formatter.format(pence / 100)

function durationLabel(coupon: Stripe.Coupon): string | null | undefined {
  if (coupon.duration === "forever") return null
  if (coupon.duration === "once") return "on your first payment"
  if (coupon.duration === "repeating" && coupon.duration_in_months) {
    return coupon.duration_in_months === 1 ? "for your first month" : `for your first ${coupon.duration_in_months} months`
  }
  return undefined
}

/**
 * Read-only view of the monthly Premium price the join journey charges and the live DISH25 promotion.
 * Returns null unless every figure is confirmed by Stripe, so the page never shows a price checkout won't honour.
 */
export async function loadDish25Pricing(): Promise<Dish25Pricing | null> {
  const key = process.env.STRIPE_SECRET_KEY
  const priceId = process.env.NEXT_PUBLIC_STRIPE_PRICE_ID
  if (!key || !priceId) return null

  const stripe = new Stripe(key)
  const [promos, price] = await Promise.all([
    stripe.promotionCodes.list({ code: DISH25_CODE, active: true, limit: 1 }),
    stripe.prices.retrieve(priceId),
  ])

  const promo = promos.data[0]
  const amount = price.unit_amount
  if (!promo || !price.livemode || !price.active || amount == null) return null
  if (price.currency !== "gbp" || price.recurring?.interval !== "month" || price.recurring.interval_count !== 1) return null

  const now = Math.floor(Date.now() / 1000)
  if (promo.customer || (promo.expires_at && promo.expires_at <= now)) return null
  if (promo.max_redemptions != null && promo.times_redeemed >= promo.max_redemptions) return null
  if (promo.restrictions.minimum_amount && promo.restrictions.minimum_amount > amount) return null

  const coupon = promo.coupon
  if (!coupon.valid || !coupon.percent_off || (coupon.redeem_by && coupon.redeem_by <= now)) return null
  const productId = typeof price.product === "string" ? price.product : price.product.id
  if (coupon.applies_to?.products?.length && !coupon.applies_to.products.includes(productId)) return null

  const duration = durationLabel(coupon)
  if (duration === undefined) return null

  return {
    regular: gbp(amount),
    discounted: gbp(Math.round(amount * (1 - coupon.percent_off / 100))),
    percentOff: coupon.percent_off,
    duration,
  }
}
