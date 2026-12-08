import type { SupabaseClient } from "@supabase/supabase-js"
import { getSupportConfig } from "@/lib/support/config"
import { fetchAllRows, InsightsQueryError, type PageResult } from "./fetch-all"
import {
  combineNationalClaimStats,
  indexLiveOffers,
  parseNationalClaimStats,
  summarizeCustomers,
  summarizeEngagement,
  summarizeMarketplace,
  summarizeNationalCatalogue,
  type CustomerRow,
  type NationalBrandRow,
  type NationalOfferRow,
  type OfferRow,
  type OfferTitleRow,
  type RestaurantRow,
  type WalletRow,
} from "./metrics"
import { trailingDaysWindow, type ReportingPeriod, type TimeWindow } from "./period"
import type { InsightPayloads, InsightSection, NationalInsights, SupportInsights } from "./types"

const CUSTOMER_COLUMNS = "id, created_at, registration_type, subscription_status, is_trialing, has_subscribed_before"
const RESTAURANT_COLUMNS = "id, name, status, is_hidden"
const OFFER_COLUMNS =
  "id, title, restaurant_id, status, is_deactivated, start_date, expiry_date, run_until_further, created_at, max_redemption_limit, redeem_count, current_period_count, recurring_type, last_reset_date, recurring_start_date"
const WALLET_COLUMNS = "id, user_id, offer_id, restaurant_id, redeem_status, created_at"
const NATIONAL_BRAND_COLUMNS = "id, status"
const NATIONAL_OFFER_COLUMNS = "id, publication_status, starts_at, ends_at"
const ID_LOOKUP_CHUNK = 150
const NATIONAL_TOP_LIMIT = 5
const RECENT_CLAIM_DAYS = 30
const POSTGRES_UNDEFINED_TABLE = "42P01"

export type InsightsContext = { db: SupabaseClient; period: ReportingPeriod; now: Date }

function countOption(from: number) {
  return from === 0 ? { count: "exact" as const } : undefined
}

function asPage<T>(query: unknown) {
  return query as PromiseLike<PageResult<T>>
}

function loadCustomerRows(db: SupabaseClient) {
  return fetchAllRows<CustomerRow>("users", (from, to) =>
    asPage(
      db
        .from("users")
        .select(CUSTOMER_COLUMNS, countOption(from))
        .eq("role", "user")
        .eq("is_deleted", false)
        .order("id", { ascending: true })
        .range(from, to),
    ),
  )
}

function loadRestaurants(db: SupabaseClient) {
  return fetchAllRows<RestaurantRow>("restaurants", (from, to) =>
    asPage(db.from("restaurants").select(RESTAURANT_COLUMNS, countOption(from)).order("id", { ascending: true }).range(from, to)),
  )
}

/** Candidate offers for "live"; dates and the parent restaurant are checked in isLiveOffer. */
function loadActiveOffers(db: SupabaseClient) {
  return fetchAllRows<OfferRow>("offers", (from, to) =>
    asPage(
      db
        .from("offers")
        .select(OFFER_COLUMNS, countOption(from))
        .eq("status", "active")
        .eq("is_deactivated", false)
        .order("id", { ascending: true })
        .range(from, to),
    ),
  )
}

function loadVoucherEntries(db: SupabaseClient) {
  return fetchAllRows<WalletRow>("wallets", (from, to) =>
    asPage(
      db
        .from("wallets")
        .select(WALLET_COLUMNS, countOption(from))
        .eq("entry_kind", "voucher")
        .order("id", { ascending: true })
        .range(from, to),
    ),
  )
}

async function loadOfferTitles(db: SupabaseClient, ids: string[]): Promise<OfferTitleRow[]> {
  const rows: OfferTitleRow[] = []
  for (let index = 0; index < ids.length; index += ID_LOOKUP_CHUNK) {
    const chunk = ids.slice(index, index + ID_LOOKUP_CHUNK)
    const { data, error } = await db.from("offers").select("id, title, restaurant_id").in("id", chunk)
    if (error) throw new InsightsQueryError("offer titles", error.message)
    rows.push(...((data ?? []) as OfferTitleRow[]))
  }
  return rows
}

async function loadCustomers({ db, period }: InsightsContext) {
  return summarizeCustomers(await loadCustomerRows(db), period)
}

async function loadMarketplace({ db, now }: InsightsContext) {
  const [restaurants, offers] = await Promise.all([loadRestaurants(db), loadActiveOffers(db)])
  return summarizeMarketplace(restaurants, offers, now)
}

async function loadEngagement({ db, period, now }: InsightsContext) {
  const [restaurants, offers, wallets] = await Promise.all([loadRestaurants(db), loadActiveOffers(db), loadVoucherEntries(db)])
  const { liveOffers, restaurantNames } = indexLiveOffers(restaurants, offers, now)

  const offerTitles = new Map<string, OfferTitleRow>(
    offers.map((offer) => [offer.id, { id: offer.id, title: offer.title, restaurant_id: offer.restaurant_id }]),
  )
  // Claims in the period can reference offers that are no longer active; look those up by id
  const periodStart = period.current.start.getTime()
  const missing = new Set<string>()
  for (const wallet of wallets) {
    if (!wallet.offer_id || offerTitles.has(wallet.offer_id) || !wallet.created_at) continue
    if (new Date(wallet.created_at).getTime() >= periodStart) missing.add(wallet.offer_id)
  }
  for (const row of await loadOfferTitles(db, [...missing])) offerTitles.set(row.id, row)

  const recentWindow: TimeWindow = trailingDaysWindow(RECENT_CLAIM_DAYS, now)
  return summarizeEngagement({ wallets, liveOffers, offerTitles, restaurantNames, period, recentWindow })
}

async function loadNationalClaimStats(db: SupabaseClient, window: TimeWindow) {
  const { data, error } = await db.rpc("national_offer_claim_stats", {
    p_from: window.start.toISOString(),
    p_to: window.end.toISOString(),
    p_brand_id: null,
    p_bucket: "day",
    p_limit: NATIONAL_TOP_LIMIT,
  })
  if (error) {
    console.error("[admin/insights] National claim stats failed:", error.message)
    return null
  }
  const parsed = parseNationalClaimStats(data)
  if (!parsed) console.error("[admin/insights] National claim stats returned an unexpected shape")
  return parsed
}

async function loadNational({ db, period, now }: InsightsContext): Promise<NationalInsights> {
  const [brands, offers, current, previous] = await Promise.all([
    fetchAllRows<NationalBrandRow>("national_brands", (from, to) =>
      asPage(db.from("national_brands").select(NATIONAL_BRAND_COLUMNS, countOption(from)).order("id", { ascending: true }).range(from, to)),
    ),
    fetchAllRows<NationalOfferRow>("national_offers", (from, to) =>
      asPage(db.from("national_offers").select(NATIONAL_OFFER_COLUMNS, countOption(from)).order("id", { ascending: true }).range(from, to)),
    ),
    loadNationalClaimStats(db, period.current),
    loadNationalClaimStats(db, period.previous),
  ])

  return {
    ...summarizeNationalCatalogue(brands, offers, now),
    claimStats: current && previous ? combineNationalClaimStats(current, previous) : null,
  }
}

async function loadSupport({ db }: InsightsContext): Promise<SupportInsights> {
  if (!getSupportConfig().enabled) return { configured: false }

  const countConversations = (apply: (query: any) => any) =>
    apply(db.from("support_conversations").select("id", { count: "exact", head: true })) as PromiseLike<{
      count: number | null
      error: { message: string; code?: string } | null
    }>

  const results = await Promise.all([
    countConversations((query) => query.eq("status", "open")),
    countConversations((query) => query.eq("status", "pending")),
    countConversations((query) => query.neq("status", "resolved").is("assigned_admin_id", null)),
  ])

  if (results.some((result) => result.error?.code === POSTGRES_UNDEFINED_TABLE)) return { configured: false }
  const failed = results.find((result) => result.error || typeof result.count !== "number")
  if (failed) throw new InsightsQueryError("support_conversations", failed.error?.message ?? "count unavailable")

  const [open, pending, unassigned] = results.map((result) => result.count as number)
  return { configured: true, open, pending, unassigned }
}

export const insightLoaders: { [S in InsightSection]: (context: InsightsContext) => Promise<InsightPayloads[S]> } = {
  customers: loadCustomers,
  marketplace: loadMarketplace,
  engagement: loadEngagement,
  national: loadNational,
  support: loadSupport,
}
