import { dayKeys, isWithin, londonDateKey, type ReportingPeriod, type TimeWindow } from "./period"
import type {
  ClaimPoint,
  CustomerInsights,
  CustomerSegment,
  EngagementInsights,
  MarketplaceInsights,
  NationalClaimStats,
  NationalInsights,
  OfferSummary,
  PeriodCount,
  RankedItem,
  RegistrationChannel,
  RegistrationPoint,
} from "./types"

const DAY_MS = 86_400_000
const RECENT_LIMIT = 5
const RANKING_LIMIT = 5
const SAMPLE_LIMIT = 8

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

/** Already filtered to role = 'user' and is_deleted = false by the query. */
export type CustomerRow = {
  id: string
  created_at: string | null
  registration_type: string | null
  subscription_status: string | null
  is_trialing: boolean | null
  has_subscribed_before: boolean | null
}

/**
 * Local membership state only (not Stripe-verified). The Stripe webhook stores a trial as
 * `inactive` + is_trialing and an ending trial as `cancelled_with_access` + is_trialing, so any
 * other status combined with is_trialing is treated as inconsistent ("other").
 */
export function classifyCustomer(row: Pick<CustomerRow, "subscription_status" | "is_trialing" | "has_subscribed_before">): CustomerSegment {
  const status = row.subscription_status
  if (row.is_trialing === true) {
    if (status === "inactive") return "trial"
    if (status === "cancelled_with_access") return "trial_ending"
    return "other"
  }
  switch (status) {
    case "active":
      return "active"
    case "cancelled_with_access":
      return "ending"
    case "cancelled":
      return "cancelled"
    case "inactive":
      return row.has_subscribed_before === true ? "inactive_previous" : "inactive_never"
    default:
      return "other"
  }
}

const MEMBERSHIP_SEGMENTS: ReadonlySet<CustomerSegment> = new Set(["active", "ending", "trial", "trial_ending"])

export function registrationChannel(registrationType: string | null): RegistrationChannel {
  if (registrationType === "free") return "free"
  if (registrationType === "subscription") return "subscription"
  return "unspecified"
}

function emptySegments(): Record<CustomerSegment, number> {
  return {
    active: 0,
    ending: 0,
    trial: 0,
    trial_ending: 0,
    cancelled: 0,
    inactive_never: 0,
    inactive_previous: 0,
    other: 0,
  }
}

function emptyCount(): PeriodCount {
  return { current: 0, previous: 0 }
}

export function summarizeCustomers(rows: CustomerRow[], period: ReportingPeriod): CustomerInsights {
  const segments = emptySegments()
  const registrations = emptyCount()
  const byChannel: Record<RegistrationChannel, PeriodCount> = {
    subscription: emptyCount(),
    free: emptyCount(),
    unspecified: emptyCount(),
  }

  const currentDays = dayKeys(period.startDate, period.days)
  const previousDays = dayKeys(period.previousStartDate, period.days)
  const currentByDay = new Map(currentDays.map((key) => [key, { subscription: 0, free: 0, unspecified: 0 }]))
  const previousByDay = new Map(previousDays.map((key) => [key, 0]))

  let originalFreeRegistrations = 0
  let originalFreeTrials = 0
  let freeWithoutMembership = 0

  for (const row of rows) {
    const segment = classifyCustomer(row)
    segments[segment] += 1

    const channel = registrationChannel(row.registration_type)
    if (channel === "free") {
      originalFreeRegistrations += 1
      if (segment === "trial" || segment === "trial_ending") originalFreeTrials += 1
      if (!MEMBERSHIP_SEGMENTS.has(segment)) freeWithoutMembership += 1
    }

    if (isWithin(row.created_at, period.current)) {
      registrations.current += 1
      byChannel[channel].current += 1
      const bucket = currentByDay.get(londonDateKey(new Date(row.created_at as string)))
      if (bucket) bucket[channel] += 1
    } else if (isWithin(row.created_at, period.previous)) {
      registrations.previous += 1
      byChannel[channel].previous += 1
      const key = londonDateKey(new Date(row.created_at as string))
      if (previousByDay.has(key)) previousByDay.set(key, (previousByDay.get(key) ?? 0) + 1)
    }
  }

  const registrationSeries: RegistrationPoint[] = currentDays.map((date, index) => {
    const bucket = currentByDay.get(date) ?? { subscription: 0, free: 0, unspecified: 0 }
    const previousDate = previousDays[index]
    return {
      date,
      ...bucket,
      total: bucket.subscription + bucket.free + bucket.unspecified,
      previousDate,
      previousTotal: previousByDay.get(previousDate) ?? 0,
    }
  })

  return {
    customers: rows.length,
    segments,
    activeMemberships: segments.active,
    endingMemberships: segments.ending,
    recordedTrials: segments.trial + segments.trial_ending,
    originalFreeRegistrations,
    originalFreeTrials,
    freeWithoutMembership,
    registrations,
    registrationsByChannel: byChannel,
    registrationSeries,
  }
}

// ---------------------------------------------------------------------------
// Restaurants and offers
// ---------------------------------------------------------------------------

export type RestaurantRow = {
  id: string
  name: string | null
  status: string | null
  is_hidden: boolean | null
}

/** Already filtered to status = 'active' and is_deactivated = false by the query. */
export type OfferRow = {
  id: string
  title: string | null
  restaurant_id: string | null
  status: string | null
  is_deactivated: boolean | null
  start_date: string | null
  expiry_date: string | null
  run_until_further: boolean | null
  created_at: string | null
  max_redemption_limit: number | null
  redeem_count: number | null
  current_period_count: number | null
  recurring_type: string | null
  last_reset_date: string | null
  recurring_start_date: string | null
}

/** Matches the public restaurant listing (`status = 'approved'` and `is_hidden = false`). */
export function isVisibleRestaurant(restaurant: Pick<RestaurantRow, "status" | "is_hidden">): boolean {
  return restaurant.status === "approved" && restaurant.is_hidden === false
}

function timeOf(value: string | null | undefined): number | null {
  if (!value) return null
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? time : null
}

/**
 * Live local offer: parent restaurant approved and visible, offer active, not deactivated,
 * started, and either ongoing (`run_until_further`) or not yet expired.
 */
export function isLiveOffer(offer: OfferRow, visibleRestaurantIds: ReadonlySet<string>, now: Date): boolean {
  if (!offer.restaurant_id || !visibleRestaurantIds.has(offer.restaurant_id)) return false
  if (offer.status !== "active" || offer.is_deactivated !== false) return false
  const start = timeOf(offer.start_date)
  if (start === null || start > now.getTime()) return false
  if (offer.run_until_further === true) return true
  const expiry = timeOf(offer.expiry_date)
  return expiry !== null && expiry > now.getTime()
}

const RESET_INTERVAL_DAYS: Record<string, number> = { weekly: 7, monthly: 30 }

/**
 * Mirrors the limit check in `/api/wallet`: a recurring offer resets lazily on the next claim
 * once its interval has passed, so an elapsed interval means the offer is claimable again.
 */
export function isAtClaimLimit(offer: OfferRow, now: Date): boolean {
  const limit = offer.max_redemption_limit
  if (!limit || limit <= 0) return false
  const recurring = offer.recurring_type && offer.recurring_type !== "never" ? offer.recurring_type : null
  if (!recurring) return (offer.redeem_count ?? 0) >= limit

  const interval = RESET_INTERVAL_DAYS[recurring]
  const lastReset = timeOf(offer.last_reset_date ?? offer.recurring_start_date ?? offer.created_at)
  if (interval && lastReset !== null && Math.floor((now.getTime() - lastReset) / DAY_MS) >= interval) return false
  return (offer.current_period_count ?? 0) >= limit
}

function toOfferSummary(offer: OfferRow, restaurantNames: ReadonlyMap<string, string | null>): OfferSummary {
  return {
    id: offer.id,
    title: offer.title,
    restaurantId: offer.restaurant_id,
    restaurantName: offer.restaurant_id ? (restaurantNames.get(offer.restaurant_id) ?? null) : null,
    createdAt: offer.created_at,
    expiryDate: offer.expiry_date,
    runUntilFurther: offer.run_until_further === true,
  }
}

export type LiveOfferIndex = {
  visibleRestaurants: RestaurantRow[]
  restaurantNames: Map<string, string | null>
  liveOffers: OfferRow[]
}

export function indexLiveOffers(restaurants: RestaurantRow[], offers: OfferRow[], now: Date): LiveOfferIndex {
  const visibleRestaurants = restaurants.filter(isVisibleRestaurant)
  const visibleIds = new Set(visibleRestaurants.map((restaurant) => restaurant.id))
  return {
    visibleRestaurants,
    restaurantNames: new Map(restaurants.map((restaurant) => [restaurant.id, restaurant.name])),
    liveOffers: offers.filter((offer) => isLiveOffer(offer, visibleIds, now)),
  }
}

export function summarizeMarketplace(restaurants: RestaurantRow[], offers: OfferRow[], now: Date): MarketplaceInsights {
  const counts = { total: restaurants.length, visible: 0, approvedHidden: 0, pending: 0, rejected: 0, other: 0 }
  for (const restaurant of restaurants) {
    if (isVisibleRestaurant(restaurant)) counts.visible += 1
    else if (restaurant.status === "approved") counts.approvedHidden += 1
    else if (restaurant.status === "pending") counts.pending += 1
    else if (restaurant.status === "rejected") counts.rejected += 1
    else counts.other += 1
  }

  const { visibleRestaurants, restaurantNames, liveOffers } = indexLiveOffers(restaurants, offers, now)
  const restaurantsWithLive = new Set(liveOffers.map((offer) => offer.restaurant_id as string))
  const withoutLive = visibleRestaurants.filter((restaurant) => !restaurantsWithLive.has(restaurant.id))

  const nowMs = now.getTime()
  const sevenDaysAhead = nowMs + 7 * DAY_MS
  const expiringSoon = liveOffers
    .filter((offer) => {
      if (offer.run_until_further === true) return false
      const expiry = timeOf(offer.expiry_date)
      return expiry !== null && expiry <= sevenDaysAhead
    })
    .sort((a, b) => (timeOf(a.expiry_date) ?? 0) - (timeOf(b.expiry_date) ?? 0))

  const offerAge = { upTo30Days: 0, days31To90: 0, over90Days: 0, unknown: 0 }
  for (const offer of liveOffers) {
    const created = timeOf(offer.created_at)
    if (created === null) offerAge.unknown += 1
    else {
      const ageDays = (nowMs - created) / DAY_MS
      if (ageDays <= 30) offerAge.upTo30Days += 1
      else if (ageDays <= 90) offerAge.days31To90 += 1
      else offerAge.over90Days += 1
    }
  }

  const recentLiveOffers = [...liveOffers]
    .sort((a, b) => (timeOf(b.created_at) ?? 0) - (timeOf(a.created_at) ?? 0))
    .slice(0, RECENT_LIMIT)
    .map((offer) => toOfferSummary(offer, restaurantNames))

  const liveOffersAtClaimLimit = liveOffers.filter((offer) => isAtClaimLimit(offer, now)).length

  // The status sync job treats a null expiry as ongoing; this dashboard follows the stricter
  // public rule, so these offers are excluded from "live" and reported for data clean-up.
  const visibleIds = new Set(visibleRestaurants.map((restaurant) => restaurant.id))
  const activeWithoutExpiryOrOngoing = offers.filter((offer) => {
    if (!offer.restaurant_id || !visibleIds.has(offer.restaurant_id)) return false
    if (offer.status !== "active" || offer.is_deactivated !== false) return false
    const start = timeOf(offer.start_date)
    return start !== null && start <= nowMs && offer.run_until_further !== true && !offer.expiry_date
  }).length

  return {
    restaurants: counts,
    restaurantsWithLiveOffers: restaurantsWithLive.size,
    restaurantsWithoutLiveOffers: withoutLive.length,
    restaurantsWithoutLiveOffersSample: withoutLive
      .slice(0, SAMPLE_LIMIT)
      .map((restaurant) => ({ id: restaurant.id, name: restaurant.name })),
    liveOffers: liveOffers.length,
    liveOffersAtClaimLimit,
    claimableLiveOffers: liveOffers.length - liveOffersAtClaimLimit,
    expiringWithin7Days: expiringSoon.length,
    expiringSoon: expiringSoon.slice(0, RECENT_LIMIT).map((offer) => toOfferSummary(offer, restaurantNames)),
    offerAge,
    recentLiveOffers,
    dataNotes: { activeWithoutExpiryOrOngoing },
  }
}

// ---------------------------------------------------------------------------
// Voucher claims
// ---------------------------------------------------------------------------

/** Already filtered to entry_kind = 'voucher' by the query. */
export type WalletRow = {
  id: string
  user_id: string | null
  offer_id: string | null
  restaurant_id: string | null
  redeem_status: boolean | null
  created_at: string | null
}

export type OfferTitleRow = { id: string; title: string | null; restaurant_id: string | null }

function rank(counts: Map<string, number>, describe: (id: string) => { label: string | null; secondary: string | null }): RankedItem[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, RANKING_LIMIT)
    .map(([id, claims]) => ({ id, claims, ...describe(id) }))
}

function increment(map: Map<string, number>, key: string | null) {
  if (key) map.set(key, (map.get(key) ?? 0) + 1)
}

export function summarizeEngagement(input: {
  wallets: WalletRow[]
  liveOffers: OfferRow[]
  offerTitles: ReadonlyMap<string, OfferTitleRow>
  restaurantNames: ReadonlyMap<string, string | null>
  period: ReportingPeriod
  recentWindow: TimeWindow
}): EngagementInsights {
  const { wallets, liveOffers, offerTitles, restaurantNames, period, recentWindow } = input

  const claims = emptyCount()
  const currentClaimants = new Set<string>()
  const previousClaimants = new Set<string>()
  const lifetimeClaimants = new Set<string>()
  const claimedEver = new Set<string>()
  const claimedRecently = new Set<string>()
  const offerClaims = new Map<string, number>()
  const restaurantClaims = new Map<string, number>()
  let lifetimeCodesRevealed = 0

  const currentDays = dayKeys(period.startDate, period.days)
  const previousDays = dayKeys(period.previousStartDate, period.days)
  const currentByDay = new Map(currentDays.map((key) => [key, 0]))
  const previousByDay = new Map(previousDays.map((key) => [key, 0]))

  for (const wallet of wallets) {
    if (wallet.user_id) lifetimeClaimants.add(wallet.user_id)
    if (wallet.offer_id) claimedEver.add(wallet.offer_id)
    if (wallet.redeem_status === true) lifetimeCodesRevealed += 1
    if (wallet.offer_id && isWithin(wallet.created_at, recentWindow)) claimedRecently.add(wallet.offer_id)

    if (isWithin(wallet.created_at, period.current)) {
      claims.current += 1
      if (wallet.user_id) currentClaimants.add(wallet.user_id)
      const key = londonDateKey(new Date(wallet.created_at as string))
      if (currentByDay.has(key)) currentByDay.set(key, (currentByDay.get(key) ?? 0) + 1)
      increment(offerClaims, wallet.offer_id)
      const restaurantId = (wallet.offer_id && offerTitles.get(wallet.offer_id)?.restaurant_id) || wallet.restaurant_id
      increment(restaurantClaims, restaurantId)
    } else if (isWithin(wallet.created_at, period.previous)) {
      claims.previous += 1
      if (wallet.user_id) previousClaimants.add(wallet.user_id)
      const key = londonDateKey(new Date(wallet.created_at as string))
      if (previousByDay.has(key)) previousByDay.set(key, (previousByDay.get(key) ?? 0) + 1)
    }
  }

  const claimSeries: ClaimPoint[] = currentDays.map((date, index) => ({
    date,
    claims: currentByDay.get(date) ?? 0,
    previousDate: previousDays[index],
    previousClaims: previousByDay.get(previousDays[index]) ?? 0,
  }))

  return {
    claims,
    uniqueClaimants: { current: currentClaimants.size, previous: previousClaimants.size },
    claimSeries,
    lifetimeEntries: wallets.length,
    lifetimeUniqueClaimants: lifetimeClaimants.size,
    lifetimeCodesRevealed,
    topOffers: rank(offerClaims, (id) => {
      const offer = offerTitles.get(id)
      return {
        label: offer?.title ?? null,
        secondary: offer?.restaurant_id ? (restaurantNames.get(offer.restaurant_id) ?? null) : null,
      }
    }),
    topRestaurants: rank(restaurantClaims, (id) => ({ label: restaurantNames.get(id) ?? null, secondary: null })),
    liveOffers: liveOffers.length,
    liveOffersWithoutClaims30Days: liveOffers.filter((offer) => !claimedRecently.has(offer.id)).length,
    liveOffersNeverClaimed: liveOffers.filter((offer) => !claimedEver.has(offer.id)).length,
  }
}

// ---------------------------------------------------------------------------
// National offers
// ---------------------------------------------------------------------------

export type NationalBrandRow = { id: string; status: string | null }
export type NationalOfferRow = {
  id: string
  publication_status: string | null
  starts_at: string | null
  ends_at: string | null
}

export function isLiveNationalOffer(offer: NationalOfferRow, now: Date): boolean {
  if (offer.publication_status !== "published") return false
  const start = timeOf(offer.starts_at)
  if (start === null || start > now.getTime()) return false
  const end = timeOf(offer.ends_at)
  return end === null || end > now.getTime()
}

export function summarizeNationalCatalogue(
  brands: NationalBrandRow[],
  offers: NationalOfferRow[],
  now: Date,
): Omit<NationalInsights, "claimStats"> {
  const byStatus: Record<string, number> = {}
  for (const brand of brands) {
    const status = brand.status ?? "unknown"
    byStatus[status] = (byStatus[status] ?? 0) + 1
  }

  const summary = { total: offers.length, liveNow: 0, publishedScheduled: 0, publishedEnded: 0, drafts: 0, paused: 0 }
  for (const offer of offers) {
    if (offer.publication_status === "draft") summary.drafts += 1
    else if (offer.publication_status === "paused") summary.paused += 1
    else if (offer.publication_status === "published") {
      if (isLiveNationalOffer(offer, now)) summary.liveNow += 1
      else if ((timeOf(offer.starts_at) ?? 0) > now.getTime()) summary.publishedScheduled += 1
      else summary.publishedEnded += 1
    }
  }

  return { brands: { active: byStatus.active ?? 0, total: brands.length, byStatus }, offers: summary }
}

function countOf(value: unknown): number | null {
  const number = typeof value === "string" ? Number(value) : value
  return typeof number === "number" && Number.isFinite(number) && number >= 0 ? number : null
}

function stringOf(value: unknown): string | null {
  return typeof value === "string" ? value : null
}

type ParsedClaimStats = { total: number; unique: number; topBrands: RankedItem[]; topOffers: RankedItem[] }

/** Validates the `national_offer_claim_stats` payload; returns null for any unexpected shape. */
export function parseNationalClaimStats(raw: unknown): ParsedClaimStats | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const stats = raw as Record<string, unknown>
  const total = countOf(stats.total_claims)
  const unique = countOf(stats.unique_customers)
  if (total === null || unique === null) return null

  const parseList = (value: unknown, idKey: string, labelKey: string, secondaryKey: string | null): RankedItem[] | null => {
    if (value === null || value === undefined) return []
    if (!Array.isArray(value)) return null
    const items: RankedItem[] = []
    for (const entry of value) {
      if (!entry || typeof entry !== "object") return null
      const row = entry as Record<string, unknown>
      const claims = countOf(row.claims)
      const id = stringOf(row[idKey])
      if (claims === null || !id) return null
      items.push({
        id,
        label: stringOf(row[labelKey]),
        secondary: secondaryKey ? stringOf(row[secondaryKey]) : null,
        claims,
      })
    }
    return items.slice(0, RANKING_LIMIT)
  }

  const topBrands = parseList(stats.top_brands, "brand_id", "brand_name", null)
  const topOffers = parseList(stats.top_offers, "offer_id", "offer_title", "brand_name")
  if (!topBrands || !topOffers) return null
  return { total, unique, topBrands, topOffers }
}

export function combineNationalClaimStats(current: ParsedClaimStats, previous: ParsedClaimStats): NationalClaimStats {
  return {
    claims: { current: current.total, previous: previous.total },
    uniqueClaimants: { current: current.unique, previous: previous.unique },
    topBrands: current.topBrands,
    topOffers: current.topOffers,
  }
}

// ---------------------------------------------------------------------------
// Comparisons
// ---------------------------------------------------------------------------

export type Comparison =
  | { kind: "flat" }
  | { kind: "new"; delta: number }
  | { kind: "change"; delta: number; percent: number }

/** Previous-period comparison that never divides by zero or invents a percentage. */
export function compareCounts(current: number, previous: number): Comparison {
  if (current === previous) return { kind: "flat" }
  if (previous === 0) return { kind: "new", delta: current }
  return { kind: "change", delta: current - previous, percent: ((current - previous) / previous) * 100 }
}
