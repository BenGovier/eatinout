import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { NextResponse, type NextRequest } from "next/server"
import supabaseAdmin from "@/lib/supabase/admin"
import { verifyAdminToken } from "@/lib/auth-admin"

export const dynamic = "force-dynamic"

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" }
const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_RANGE_DAYS = 30
const MAX_RANGE_DAYS = 731
const PAGE_SIZE = 1000
const MAX_ROWS = 50_000
const TOP_LIMIT = 10
const CHANNELS = ["whatsapp", "native", "copy"] as const
type Channel = (typeof CHANNELS)[number]
const EVENT_TYPES = ["offer_share", "shared_visit", "registration_started", "registration_completed", "offer_claim"]
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const ISO_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/
const ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/

type EventRow = {
  event_type: string
  brand_id: string | null
  offer_id: string | null
  user_id: string | null
  visitor_id: string | null
  share_channel: string | null
  metadata: Record<string, unknown> | null
}

type Funnel = { shares: number; visits: number; started: number; verified: number; claims: number }
const emptyFunnel = (): Funnel => ({ shares: 0, visits: 0, started: 0, verified: 0, claims: 0 })

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS })
}

function parseBoundary(raw: string, kind: "from" | "to"): Date | null {
  if (DATE_ONLY_PATTERN.test(raw)) {
    const date = new Date(`${raw}T00:00:00.000Z`)
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) return null
    return kind === "to" ? new Date(date.getTime() + DAY_MS) : date
  }
  if (ISO_DATETIME_PATTERN.test(raw)) {
    const date = new Date(raw)
    return Number.isNaN(date.getTime()) ? null : date
  }
  return null
}

function isChannel(value: unknown): value is Channel {
  return typeof value === "string" && (CHANNELS as readonly string[]).includes(value)
}

function metaString(row: EventRow, key: string) {
  const value = row.metadata?.[key]
  return typeof value === "string" && ID_PATTERN.test(value) ? value : null
}

async function loadEvents(from: Date, to: Date, brandId: string | null) {
  const rows: EventRow[] = []
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
    let query = supabaseAdmin
      .from("national_offer_events")
      .select("event_type, brand_id, offer_id, user_id, visitor_id, share_channel, metadata")
      .in("event_type", EVENT_TYPES)
      .gte("occurred_at", from.toISOString())
      .lt("occurred_at", to.toISOString())
      .order("occurred_at", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1)
    if (brandId) query = query.or(`brand_id.eq.${brandId},metadata->>share_brand_id.eq.${brandId}`)
    const { data, error } = await query
    if (error) {
      if (error.code === "PGRST103") break
      throw new Error(error.message)
    }
    rows.push(...((data ?? []) as EventRow[]))
    if ((data ?? []).length < PAGE_SIZE) return { rows, truncated: false }
  }
  return { rows, truncated: rows.length >= MAX_ROWS }
}

async function GET_handler(req: NextRequest) {
  const admin = await verifyAdminToken(req)
  if (!admin.success) {
    const forbidden = admin.message === "Unauthorized - Not an admin"
    return json({ success: false, message: forbidden ? "Forbidden" : "Unauthorized" }, forbidden ? 403 : 401)
  }

  const params = req.nextUrl.searchParams
  const errors: Record<string, string> = {}
  const rawTo = params.get("to")?.trim()
  const rawFrom = params.get("from")?.trim()
  const to = rawTo ? parseBoundary(rawTo, "to") : new Date()
  if (!to) errors.to = "Use YYYY-MM-DD or an ISO 8601 date-time with a timezone"
  const from = rawFrom ? parseBoundary(rawFrom, "from") : to ? new Date(to.getTime() - DEFAULT_RANGE_DAYS * DAY_MS) : null
  if (!from) errors.from = "Use YYYY-MM-DD or an ISO 8601 date-time with a timezone"
  if (from && to) {
    if (from >= to) errors.range = "'from' must be before 'to'"
    else if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) errors.range = `Date range cannot exceed ${MAX_RANGE_DAYS} days`
  }
  const brandId = params.get("brandId")?.trim() || null
  if (brandId !== null && !ID_PATTERN.test(brandId)) errors.brandId = "Invalid brand id"
  if (Object.keys(errors).length > 0 || !from || !to) return json({ success: false, message: "Invalid filters", errors }, 400)

  try {
    const { rows, truncated } = await loadEvents(from, to, brandId)

    const totals = emptyFunnel()
    const outcomes: Record<string, number> = {}
    const byChannel = Object.fromEntries(CHANNELS.map((c) => [c, emptyFunnel()])) as Record<Channel, Funnel>
    const byBrand = new Map<string, Funnel>()
    const byOffer = new Map<string, Funnel>()
    const visitors = new Set<string>()
    const verifiedUsers = new Set<string>()
    const claimKeys = new Set<string>()

    const bump = (map: Map<string, Funnel>, id: string | null, key: keyof Funnel) => {
      if (!id) return
      const funnel = map.get(id) ?? emptyFunnel()
      funnel[key] += 1
      map.set(id, funnel)
    }

    for (const row of rows) {
      if (!isChannel(row.share_channel)) continue
      const channel = row.share_channel
      // Shares and visits belong to the offer they were for. Sign-ups and claims credit the shared offer that
      // brought the person in; the claimed offer may differ.
      const sharedBrand = row.event_type === "offer_share" || row.event_type === "shared_visit" ? row.brand_id : metaString(row, "share_brand_id")
      const sharedOffer = row.event_type === "offer_share" || row.event_type === "shared_visit" ? row.offer_id : metaString(row, "share_offer_id")
      if (brandId && sharedBrand !== brandId) continue

      let key: keyof Funnel | null = null
      if (row.event_type === "offer_share") {
        key = "shares"
        const outcome = typeof row.metadata?.outcome === "string" ? row.metadata.outcome : "unknown"
        outcomes[outcome] = (outcomes[outcome] ?? 0) + 1
      } else if (row.event_type === "shared_visit") {
        key = "visits"
        if (row.visitor_id) visitors.add(row.visitor_id)
      } else if (row.event_type === "registration_started") {
        key = "started"
      } else if (row.event_type === "registration_completed") {
        if (!row.user_id || verifiedUsers.has(row.user_id)) continue
        verifiedUsers.add(row.user_id)
        key = "verified"
      } else if (row.event_type === "offer_claim") {
        const claimKey = `${row.user_id ?? ""}|${row.offer_id ?? ""}`
        if (claimKeys.has(claimKey)) continue
        claimKeys.add(claimKey)
        key = "claims"
      }
      if (!key) continue
      totals[key] += 1
      byChannel[channel][key] += 1
      bump(byBrand, sharedBrand, key)
      bump(byOffer, sharedOffer, key)
    }

    const rank = (map: Map<string, Funnel>) =>
      [...map.entries()]
        .sort((a, b) => b[1].verified - a[1].verified || b[1].visits - a[1].visits || b[1].shares - a[1].shares)
        .slice(0, TOP_LIMIT)

    const topBrands = rank(byBrand)
    const topOffers = rank(byOffer)
    const offerIds = topOffers.map(([id]) => id)
    const [offersResult] = await Promise.all([
      offerIds.length
        ? supabaseAdmin.from("national_offers").select("id, title, brand_id").in("id", offerIds)
        : Promise.resolve({ data: [], error: null }),
    ])
    if (offersResult.error) throw new Error(offersResult.error.message)
    const offers = new Map(((offersResult.data ?? []) as { id: string; title: string | null; brand_id: string | null }[]).map((o) => [o.id, o]))
    const brandIds = [...new Set([...topBrands.map(([id]) => id), ...[...offers.values()].map((o) => o.brand_id ?? "")].filter(Boolean))]
    const brandsResult = brandIds.length
      ? await supabaseAdmin.from("national_brands").select("id, name").in("id", brandIds)
      : { data: [], error: null }
    if (brandsResult.error) throw new Error(brandsResult.error.message)
    const brands = new Map(((brandsResult.data ?? []) as { id: string; name: string | null }[]).map((b) => [b.id, b.name]))

    return json({
      success: true,
      filters: { from: from.toISOString(), to: to.toISOString(), brandId },
      truncated,
      totals: { ...totals, uniqueVisitors: visitors.size },
      shareOutcomes: outcomes,
      byChannel: CHANNELS.map((channel) => ({ channel, ...byChannel[channel] })),
      topBrands: topBrands.map(([id, funnel]) => ({ id, name: brands.get(id) ?? "Unknown brand", ...funnel })),
      topOffers: topOffers.map(([id, funnel]) => {
        const offer = offers.get(id)
        return {
          id,
          title: offer?.title ?? "Unknown offer",
          brandName: offer?.brand_id ? brands.get(offer.brand_id) ?? null : null,
          ...funnel,
        }
      }),
    })
  } catch (error) {
    console.error("[admin/national/sharing] Failed:", error instanceof Error ? error.message : "unknown error")
    return json({ success: false, message: "Sharing reporting is temporarily unavailable" }, 500)
  }
}

export const GET = withAdminRoute(GET_handler)
