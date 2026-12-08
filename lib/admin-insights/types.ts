export const INSIGHT_SECTIONS = ["customers", "marketplace", "engagement", "national", "support"] as const
export type InsightSection = (typeof INSIGHT_SECTIONS)[number]

export type PeriodSummary = {
  range: string
  days: number
  startDate: string
  endDate: string
  previousStartDate: string
  previousEndDate: string
  includesToday: boolean
}

export type PeriodCount = { current: number; previous: number }

export type CustomerSegment =
  | "active"
  | "ending"
  | "trial"
  | "trial_ending"
  | "cancelled"
  | "inactive_never"
  | "inactive_previous"
  | "other"

export type RegistrationChannel = "subscription" | "free" | "unspecified"

export type RegistrationPoint = {
  date: string
  subscription: number
  free: number
  unspecified: number
  total: number
  previousDate: string
  previousTotal: number
}

export type CustomerInsights = {
  customers: number
  segments: Record<CustomerSegment, number>
  activeMemberships: number
  endingMemberships: number
  recordedTrials: number
  originalFreeRegistrations: number
  originalFreeTrials: number
  freeWithoutMembership: number
  registrations: PeriodCount
  registrationsByChannel: Record<RegistrationChannel, PeriodCount>
  registrationSeries: RegistrationPoint[]
}

export type OfferSummary = {
  id: string
  title: string | null
  restaurantId: string | null
  restaurantName: string | null
  createdAt: string | null
  expiryDate: string | null
  runUntilFurther: boolean
}

export type MarketplaceInsights = {
  restaurants: {
    total: number
    visible: number
    approvedHidden: number
    pending: number
    rejected: number
    other: number
  }
  restaurantsWithLiveOffers: number
  restaurantsWithoutLiveOffers: number
  restaurantsWithoutLiveOffersSample: Array<{ id: string; name: string | null }>
  liveOffers: number
  liveOffersAtClaimLimit: number
  claimableLiveOffers: number
  expiringWithin7Days: number
  expiringSoon: OfferSummary[]
  offerAge: { upTo30Days: number; days31To90: number; over90Days: number; unknown: number }
  recentLiveOffers: OfferSummary[]
  dataNotes: { activeWithoutExpiryOrOngoing: number }
}

export type RankedItem = { id: string; label: string | null; secondary: string | null; claims: number }

export type ClaimPoint = { date: string; claims: number; previousDate: string; previousClaims: number }

export type EngagementInsights = {
  claims: PeriodCount
  uniqueClaimants: PeriodCount
  claimSeries: ClaimPoint[]
  lifetimeEntries: number
  lifetimeUniqueClaimants: number
  lifetimeCodesRevealed: number
  topOffers: RankedItem[]
  topRestaurants: RankedItem[]
  liveOffers: number
  liveOffersWithoutClaims30Days: number
  liveOffersNeverClaimed: number
}

export type NationalClaimStats = {
  claims: PeriodCount
  uniqueClaimants: PeriodCount
  topBrands: RankedItem[]
  topOffers: RankedItem[]
}

export type NationalInsights = {
  brands: { active: number; total: number; byStatus: Record<string, number> }
  offers: {
    total: number
    liveNow: number
    publishedScheduled: number
    publishedEnded: number
    drafts: number
    paused: number
  }
  /** Null when the claim statistics function could not be read; never shown as zero. */
  claimStats: NationalClaimStats | null
}

export type SupportInsights =
  | { configured: false }
  | { configured: true; open: number; pending: number; unassigned: number }

export type InsightPayloads = {
  customers: CustomerInsights
  marketplace: MarketplaceInsights
  engagement: EngagementInsights
  national: NationalInsights
  support: SupportInsights
}

export type InsightResponse<S extends InsightSection> = {
  success: true
  section: S
  generatedAt: string
  period: PeriodSummary
  data: InsightPayloads[S]
}
