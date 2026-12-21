import { describe, expect, it } from "vitest"
import { fetchAllRows, InsightsQueryError } from "@/lib/admin-insights/fetch-all"
import {
  classifyCustomer,
  compareCounts,
  isAtClaimLimit,
  isLiveNationalOffer,
  isLiveOffer,
  isVisibleRestaurant,
  parseNationalClaimStats,
  registrationChannel,
  summarizeCustomers,
  summarizeEngagement,
  summarizeMarketplace,
  summarizeNationalCatalogue,
  type CustomerRow,
  type OfferRow,
  type RestaurantRow,
  type WalletRow,
} from "@/lib/admin-insights/metrics"
import { londonDateKey, londonMidnight, resolvePeriod, trailingDaysWindow } from "@/lib/admin-insights/period"

const NOW = new Date("2026-12-07T12:00:00Z")

function period(query: string, now = NOW) {
  const result = resolvePeriod(new URLSearchParams(query), now)
  if (!result.period) throw new Error(result.error)
  return result.period
}

function customer(overrides: Partial<CustomerRow> = {}): CustomerRow {
  return {
    id: crypto.randomUUID(),
    created_at: "2025-01-01T10:00:00Z",
    registration_type: "subscription",
    subscription_status: "inactive",
    is_trialing: false,
    has_subscribed_before: false,
    ...overrides,
  }
}

function restaurant(overrides: Partial<RestaurantRow> = {}): RestaurantRow {
  return { id: crypto.randomUUID(), name: "Bistro", status: "approved", is_hidden: false, ...overrides }
}

function offer(restaurantId: string, overrides: Partial<OfferRow> = {}): OfferRow {
  return {
    id: crypto.randomUUID(),
    title: "2 for 1",
    restaurant_id: restaurantId,
    status: "active",
    is_deactivated: false,
    start_date: "2026-01-01T00:00:00Z",
    expiry_date: null,
    run_until_further: true,
    created_at: "2026-01-01T00:00:00Z",
    max_redemption_limit: null,
    redeem_count: 0,
    current_period_count: 0,
    recurring_type: "never",
    last_reset_date: null,
    recurring_start_date: null,
    ...overrides,
  }
}

describe("reporting periods (Europe/London)", () => {
  it("defaults to 30 London calendar days ending today with an equal, non-overlapping previous period", () => {
    const p = period("")
    expect(p.range).toBe("30")
    expect(p.days).toBe(30)
    expect(p.startDate).toBe("2026-11-08")
    expect(p.endDate).toBe("2026-12-07")
    expect(p.previousStartDate).toBe("2026-10-09")
    expect(p.previousEndDate).toBe("2026-11-07")
    expect(p.previous.end.getTime()).toBe(p.current.start.getTime())
    expect(p.includesToday).toBe(true)
  })

  it("uses London midnight across GMT and BST", () => {
    expect(londonMidnight("2026-12-07").toISOString()).toBe("2026-12-07T00:00:00.000Z")
    expect(londonMidnight("2026-07-01").toISOString()).toBe("2026-06-30T23:00:00.000Z")
    // Clocks went back on 25 October 2026, so the previous midnight was in BST
    expect(londonMidnight("2026-10-25").toISOString()).toBe("2026-10-24T23:00:00.000Z")
    expect(londonMidnight("2026-10-26").toISOString()).toBe("2026-10-26T00:00:00.000Z")
  })

  it("assigns late-evening UTC instants in summer to the next London day", () => {
    expect(londonDateKey(new Date("2026-07-01T23:30:00Z"))).toBe("2026-07-02")
    expect(londonDateKey(new Date("2026-12-01T23:30:00Z"))).toBe("2026-12-01")
  })

  it("accepts a valid custom range and compares it with the same number of preceding days", () => {
    const p = period("range=custom&from=2026-11-01&to=2026-11-10")
    expect(p.days).toBe(10)
    expect(p.previousStartDate).toBe("2026-10-22")
    expect(p.previousEndDate).toBe("2026-10-31")
    expect(p.includesToday).toBe(false)
  })

  it.each([
    ["range=14", "Range must be"],
    ["range=custom&from=2026-11-10&to=2026-11-01", "on or before"],
    ["range=custom&from=2026-12-01&to=2026-12-08", "future"],
    ["range=custom&from=2026-02-30&to=2026-03-01", "YYYY-MM-DD"],
    ["range=custom&from=2024-01-01&to=2026-12-01", "cannot exceed"],
  ])("rejects %s", (query, message) => {
    const result = resolvePeriod(new URLSearchParams(query), NOW)
    expect(result.period).toBeUndefined()
    expect(result.error).toContain(message)
  })

  it("builds a trailing window that includes today", () => {
    const window = trailingDaysWindow(30, NOW)
    expect(window.start.toISOString()).toBe("2026-11-08T00:00:00.000Z")
    expect(window.end.toISOString()).toBe("2026-12-08T00:00:00.000Z")
  })
})

describe("membership classification", () => {
  it.each([
    [{ subscription_status: "active", is_trialing: false }, "active"],
    [{ subscription_status: "cancelled_with_access", is_trialing: false }, "ending"],
    [{ subscription_status: "inactive", is_trialing: true }, "trial"],
    [{ subscription_status: "cancelled_with_access", is_trialing: true }, "trial_ending"],
    [{ subscription_status: "cancelled", is_trialing: false }, "cancelled"],
    [{ subscription_status: "inactive", is_trialing: false, has_subscribed_before: true }, "inactive_previous"],
    [{ subscription_status: "inactive", is_trialing: false, has_subscribed_before: false }, "inactive_never"],
    [{ subscription_status: "active", is_trialing: true }, "other"],
    [{ subscription_status: null, is_trialing: null }, "other"],
  ] as const)("classifies %o as %s", (fields, expected) => {
    expect(classifyCustomer({ has_subscribed_before: false, ...fields })).toBe(expected)
  })

  it("keeps active trials out of active non-trial memberships", () => {
    const summary = summarizeCustomers(
      [customer({ subscription_status: "active" }), customer({ subscription_status: "inactive", is_trialing: true })],
      period(""),
    )
    expect(summary.activeMemberships).toBe(1)
    expect(summary.recordedTrials).toBe(1)
  })

  it("maps registration types without treating subscription sign-ups as conversions", () => {
    expect(registrationChannel("subscription")).toBe("subscription")
    expect(registrationChannel("free")).toBe("free")
    expect(registrationChannel(null)).toBe("unspecified")
    expect(registrationChannel("campaign")).toBe("unspecified")
  })
})

describe("customer summary", () => {
  it("counts registrations by London day in the current and previous periods only", () => {
    const p = period("range=7")
    const rows = [
      customer({ created_at: "2026-12-07T09:00:00Z", registration_type: "free" }),
      customer({ created_at: "2026-12-01T00:00:00Z" }), // first instant of the period
      customer({ created_at: "2026-11-30T23:59:59Z" }), // last instant of the previous period
      customer({ created_at: "2026-11-24T00:00:00Z", registration_type: null }),
      customer({ created_at: "2026-11-23T23:59:59Z" }), // before both periods
      customer({ created_at: null }),
    ]
    const summary = summarizeCustomers(rows, p)
    expect(summary.customers).toBe(6)
    expect(summary.registrations).toEqual({ current: 2, previous: 2 })
    expect(summary.registrationsByChannel.free).toEqual({ current: 1, previous: 0 })
    expect(summary.registrationsByChannel.unspecified).toEqual({ current: 0, previous: 1 })
    expect(summary.registrationSeries).toHaveLength(7)
    expect(summary.registrationSeries[0]).toMatchObject({ date: "2026-12-01", subscription: 1, previousDate: "2026-11-24", previousTotal: 1 })
    expect(summary.registrationSeries[6]).toMatchObject({ date: "2026-12-07", free: 1, total: 1, previousTotal: 1 })
  })

  it("reports original free registrations, free trials and free accounts without membership", () => {
    const summary = summarizeCustomers(
      [
        customer({ registration_type: "free", subscription_status: "inactive", is_trialing: true }),
        customer({ registration_type: "free", subscription_status: "active" }),
        customer({ registration_type: "free", subscription_status: "cancelled" }),
        customer({ registration_type: "free", subscription_status: "inactive" }),
        customer({ registration_type: "subscription", subscription_status: "inactive" }),
      ],
      period(""),
    )
    expect(summary.originalFreeRegistrations).toBe(4)
    expect(summary.originalFreeTrials).toBe(1)
    expect(summary.freeWithoutMembership).toBe(2)
    expect(summary.segments.inactive_never).toBe(2)
    expect(summary.segments.cancelled).toBe(1)
  })

  it("returns zero-filled series for an empty dataset", () => {
    const summary = summarizeCustomers([], period("range=7"))
    expect(summary.customers).toBe(0)
    expect(summary.registrations).toEqual({ current: 0, previous: 0 })
    expect(summary.registrationSeries.every((point) => point.total === 0 && point.previousTotal === 0)).toBe(true)
  })
})

describe("offer visibility", () => {
  const visible = restaurant()
  const visibleIds = new Set([visible.id])

  it("only treats approved, unhidden restaurants as visible", () => {
    expect(isVisibleRestaurant({ status: "approved", is_hidden: false })).toBe(true)
    expect(isVisibleRestaurant({ status: "approved", is_hidden: true })).toBe(false)
    expect(isVisibleRestaurant({ status: "approved", is_hidden: null })).toBe(false)
    expect(isVisibleRestaurant({ status: "pending", is_hidden: false })).toBe(false)
  })

  it.each([
    ["an ongoing started offer", {}, true],
    ["an offer with a future expiry", { run_until_further: false, expiry_date: "2026-12-20T00:00:00Z" }, true],
    ["an expired offer", { run_until_further: false, expiry_date: "2026-12-07T11:59:59Z" }, false],
    ["an offer with no expiry that is not ongoing", { run_until_further: false, expiry_date: null }, false],
    ["an offer that has not started", { start_date: "2026-12-08T00:00:00Z" }, false],
    ["an offer with no start date", { start_date: null }, false],
    ["a deactivated offer", { is_deactivated: true }, false],
    ["an inactive offer", { status: "inactive" }, false],
  ] as const)("classifies %s", (_label, overrides, expected) => {
    expect(isLiveOffer(offer(visible.id, overrides), visibleIds, NOW)).toBe(expected)
  })

  it("excludes offers from hidden or unknown restaurants", () => {
    expect(isLiveOffer(offer("hidden-restaurant"), visibleIds, NOW)).toBe(false)
    expect(isLiveOffer(offer(visible.id, { restaurant_id: null }), visibleIds, NOW)).toBe(false)
  })

  it("distinguishes live offers from offers at their claim limit", () => {
    expect(isAtClaimLimit(offer(visible.id, { max_redemption_limit: 5, redeem_count: 5 }), NOW)).toBe(true)
    expect(isAtClaimLimit(offer(visible.id, { max_redemption_limit: 5, redeem_count: 4 }), NOW)).toBe(false)
    expect(isAtClaimLimit(offer(visible.id, { max_redemption_limit: null, redeem_count: 99 }), NOW)).toBe(false)
    const weekly = { max_redemption_limit: 2, current_period_count: 2, recurring_type: "weekly" }
    expect(isAtClaimLimit(offer(visible.id, { ...weekly, last_reset_date: "2026-12-05T00:00:00Z" }), NOW)).toBe(true)
    // The interval has passed, so the next claim resets the counter
    expect(isAtClaimLimit(offer(visible.id, { ...weekly, last_reset_date: "2026-11-29T00:00:00Z" }), NOW)).toBe(false)
  })
})

describe("marketplace summary", () => {
  it("counts restaurants, live offers, expiry and age buckets", () => {
    const a = restaurant({ name: "A" })
    const b = restaurant({ name: "B" })
    const hidden = restaurant({ is_hidden: true })
    const pending = restaurant({ status: "pending" })
    const rejected = restaurant({ status: "rejected" })
    const offers = [
      offer(a.id, { created_at: "2026-12-01T00:00:00Z" }),
      offer(a.id, { created_at: "2026-10-01T00:00:00Z", run_until_further: false, expiry_date: "2026-12-10T00:00:00Z" }),
      offer(a.id, { created_at: "2025-01-01T00:00:00Z", max_redemption_limit: 1, redeem_count: 1 }),
      offer(hidden.id),
      offer(a.id, { run_until_further: false, expiry_date: null }),
    ]
    const summary = summarizeMarketplace([a, b, hidden, pending, rejected], offers, NOW)
    expect(summary.restaurants).toMatchObject({ total: 5, visible: 2, approvedHidden: 1, pending: 1, rejected: 1 })
    expect(summary.liveOffers).toBe(3)
    expect(summary.restaurantsWithLiveOffers).toBe(1)
    expect(summary.restaurantsWithoutLiveOffers).toBe(1)
    expect(summary.restaurantsWithoutLiveOffersSample).toEqual([{ id: b.id, name: "B" }])
    expect(summary.expiringWithin7Days).toBe(1)
    expect(summary.offerAge).toEqual({ upTo30Days: 1, days31To90: 1, over90Days: 1, unknown: 0 })
    expect(summary.liveOffersAtClaimLimit).toBe(1)
    expect(summary.claimableLiveOffers).toBe(2)
    expect(summary.recentLiveOffers[0].restaurantName).toBe("A")
    expect(summary.dataNotes.activeWithoutExpiryOrOngoing).toBe(1)
  })

  it("handles an empty marketplace", () => {
    const summary = summarizeMarketplace([], [], NOW)
    expect(summary.liveOffers).toBe(0)
    expect(summary.restaurantsWithoutLiveOffers).toBe(0)
    expect(summary.recentLiveOffers).toEqual([])
  })
})

describe("engagement summary", () => {
  function wallet(overrides: Partial<WalletRow>): WalletRow {
    return { id: crypto.randomUUID(), user_id: "u1", offer_id: null, restaurant_id: null, redeem_status: false, created_at: null, ...overrides }
  }

  it("counts dated claims, unique claimants, rankings and unclaimed live offers", () => {
    const r = restaurant({ name: "Trattoria" })
    const claimed = offer(r.id, { title: "Free dessert" })
    const old = offer(r.id, { title: "Old claim" })
    const never = offer(r.id)
    const p = period("range=7")
    const wallets = [
      wallet({ user_id: "u1", offer_id: claimed.id, restaurant_id: r.id, created_at: "2026-12-06T10:00:00Z", redeem_status: true }),
      wallet({ user_id: "u1", offer_id: claimed.id, restaurant_id: r.id, created_at: "2026-12-02T10:00:00Z" }),
      wallet({ user_id: "u2", offer_id: claimed.id, restaurant_id: r.id, created_at: "2026-11-25T10:00:00Z" }),
      wallet({ user_id: "u3", offer_id: old.id, restaurant_id: r.id, created_at: "2026-06-01T10:00:00Z" }),
    ]
    const summary = summarizeEngagement({
      wallets,
      liveOffers: [claimed, old, never],
      offerTitles: new Map([claimed, old].map((o) => [o.id, { id: o.id, title: o.title, restaurant_id: o.restaurant_id }])),
      restaurantNames: new Map([[r.id, r.name]]),
      period: p,
      recentWindow: trailingDaysWindow(30, NOW),
    })
    expect(summary.claims).toEqual({ current: 2, previous: 1 })
    expect(summary.uniqueClaimants).toEqual({ current: 1, previous: 1 })
    expect(summary.lifetimeEntries).toBe(4)
    expect(summary.lifetimeUniqueClaimants).toBe(3)
    expect(summary.lifetimeCodesRevealed).toBe(1)
    expect(summary.topOffers).toEqual([{ id: claimed.id, claims: 2, label: "Free dessert", secondary: "Trattoria" }])
    expect(summary.topRestaurants).toEqual([{ id: r.id, claims: 2, label: "Trattoria", secondary: null }])
    expect(summary.liveOffersWithoutClaims30Days).toBe(2)
    expect(summary.liveOffersNeverClaimed).toBe(1)
    expect(summary.claimSeries.find((point) => point.date === "2026-12-06")?.claims).toBe(1)
  })

  it("returns zeros, not invented values, for no claims", () => {
    const summary = summarizeEngagement({
      wallets: [],
      liveOffers: [],
      offerTitles: new Map(),
      restaurantNames: new Map(),
      period: period(""),
      recentWindow: trailingDaysWindow(30, NOW),
    })
    expect(summary.claims).toEqual({ current: 0, previous: 0 })
    expect(summary.topOffers).toEqual([])
    expect(summary.claimSeries).toHaveLength(30)
  })
})

describe("national offers", () => {
  it("only counts published offers inside their dates as live", () => {
    expect(isLiveNationalOffer({ id: "1", publication_status: "published", starts_at: "2026-12-01T00:00:00Z", ends_at: null }, NOW)).toBe(true)
    expect(isLiveNationalOffer({ id: "2", publication_status: "published", starts_at: "2026-12-08T00:00:00Z", ends_at: null }, NOW)).toBe(false)
    expect(isLiveNationalOffer({ id: "3", publication_status: "published", starts_at: "2026-11-01T00:00:00Z", ends_at: "2026-12-01T00:00:00Z" }, NOW)).toBe(false)
    expect(isLiveNationalOffer({ id: "4", publication_status: "draft", starts_at: "2026-11-01T00:00:00Z", ends_at: null }, NOW)).toBe(false)
  })

  it("summarises the catalogue", () => {
    const summary = summarizeNationalCatalogue(
      [{ id: "b1", status: "active" }, { id: "b2", status: "inactive" }],
      [
        { id: "d", publication_status: "draft", starts_at: null, ends_at: null },
        { id: "s", publication_status: "published", starts_at: "2027-01-01T00:00:00Z", ends_at: null },
        { id: "l", publication_status: "published", starts_at: "2026-11-01T00:00:00Z", ends_at: null },
        { id: "p", publication_status: "paused", starts_at: null, ends_at: null },
      ],
      NOW,
    )
    expect(summary.brands).toMatchObject({ active: 1, total: 2 })
    expect(summary.offers).toMatchObject({ total: 4, liveNow: 1, publishedScheduled: 1, drafts: 1, paused: 1, publishedEnded: 0 })
  })

  it("validates the claim statistics payload", () => {
    expect(
      parseNationalClaimStats({
        total_claims: "4",
        unique_customers: 3,
        top_brands: [{ brand_id: "b1", brand_name: "Brand", claims: 4 }],
        top_offers: null,
      }),
    ).toEqual({ total: 4, unique: 3, topBrands: [{ id: "b1", label: "Brand", secondary: null, claims: 4 }], topOffers: [] })
    expect(parseNationalClaimStats(null)).toBeNull()
    expect(parseNationalClaimStats({ total_claims: -1, unique_customers: 0 })).toBeNull()
    expect(parseNationalClaimStats({ total_claims: 1, unique_customers: 1, top_brands: [{ claims: 1 }] })).toBeNull()
  })
})

describe("previous-period comparisons", () => {
  it("never divides by a zero previous total", () => {
    expect(compareCounts(0, 0)).toEqual({ kind: "flat" })
    expect(compareCounts(5, 0)).toEqual({ kind: "new", delta: 5 })
    expect(compareCounts(21, 52)).toMatchObject({ kind: "change", delta: -31 })
    expect((compareCounts(15, 10) as { percent: number }).percent).toBe(50)
  })
})

describe("paginated reads", () => {
  function pager(rows: number[], pageCap = Infinity) {
    const calls: Array<[number, number]> = []
    const fetchPage = async (from: number, to: number) => {
      calls.push([from, to])
      return { data: rows.slice(from, Math.min(to + 1, from + pageCap)), error: null, count: from === 0 ? rows.length : null }
    }
    return { calls, fetchPage }
  }

  it("reads every page, including when the server caps page size", async () => {
    const rows = Array.from({ length: 2500 }, (_, index) => index)
    const { fetchPage, calls } = pager(rows, 400)
    await expect(fetchAllRows("test", fetchPage)).resolves.toHaveLength(2500)
    expect(calls.length).toBe(7)
  })

  it("returns an empty array for an empty table", async () => {
    await expect(fetchAllRows("test", pager([]).fetchPage)).resolves.toEqual([])
  })

  it("throws rather than returning partial results", async () => {
    await expect(fetchAllRows("test", async () => ({ data: null, error: { message: "boom" }, count: null }))).rejects.toThrow(InsightsQueryError)
    await expect(fetchAllRows("test", async () => ({ data: [1], error: null, count: null }))).rejects.toThrow("row count unavailable")
    await expect(
      fetchAllRows("test", async (from) => ({ data: from === 0 ? [1] : [], error: null, count: from === 0 ? 3 : null })),
    ).rejects.toThrow("rows changed")
    await expect(fetchAllRows("test", async () => ({ data: [1], error: null, count: 10 }), { maxRows: 5 })).rejects.toThrow("too many rows")
  })
})
