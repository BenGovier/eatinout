import { beforeEach, describe, expect, it, vi } from "vitest"
import { GET } from "@/app/api/restaurants/all/route"
import { resolveRestaurantRadiusMiles } from "@/lib/restaurant-radius-filter"

type Row = Record<string, any>
const tables: Record<string, Row[]> = {}
const updates: { table: string; values: Row }[] = []

type Result = { data: Row[] | null; error: null }

class FakeQuery {
  private filters: ((row: Row) => boolean)[] = []
  private window: [number, number] | null = null
  private updateValues: Row | null = null
  constructor(private table: string) {}
  select() { return this }
  order() { return this }
  eq(column: string, value: unknown) {
    if (!column.includes(".")) this.filters.push((row) => row[column] === value)
    return this
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[column]))
    return this
  }
  ilike(column: string, pattern: string) {
    const needle = pattern.replace(/%/g, "").toLowerCase()
    this.filters.push((row) => String(row[column] ?? "").toLowerCase().includes(needle))
    return this
  }
  range(from: number, to: number) { this.window = [from, to]; return this }
  update(values: Row) { this.updateValues = values; return this }
  then(resolve: (v: Result) => unknown, reject?: (e: unknown) => unknown) {
    let result: Result
    if (this.updateValues) {
      updates.push({ table: this.table, values: this.updateValues })
      result = { data: null, error: null }
    } else {
      let rows = (tables[this.table] ?? []).filter((row) => this.filters.every((f) => f(row)))
      if (this.window) rows = rows.slice(this.window[0], this.window[1] + 1)
      result = { data: rows, error: null }
    }
    return Promise.resolve(result).then(resolve, reject)
  }
}

vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: { from: (table: string) => new FakeQuery(table) },
}))
vi.mock("@/lib/storage-url", () => ({ getStorageUrl: (path: string) => path }))


const BLACKPOOL = { lat: 53.8189, lng: -3.05446 }

function restaurant(id: string, name: string, opts: Partial<Row> & { areas?: string[]; areaPins?: Row[] } = {}): Row {
  const { areas = [], areaPins = [], ...rest } = opts
  return {
    id, name, slug: id, city: "", lat: null, lng: null,
    status: "approved", is_hidden: false, dine_in: true, dine_out: false,
    created_at: "2026-01-01T00:00:00Z",
    home_is_pinned: false, home_pin_priority: null, home_pinned_at: null,
    restaurant_areas: areas.map((area_id) => ({ area_id })),
    restaurant_categories: [], restaurant_images: [],
    restaurant_area_pins: areaPins,
    ...rest,
  }
}

function offer(id: string, restaurant_id: string, extra: Partial<Row> = {}): Row {
  return {
    id, restaurant_id, title: `Offer ${id}`, valid_days: [], valid_hours: null,
    start_date: "2026-01-01T00:00:00Z", expiry_date: null, status: "active",
    is_deactivated: false, redeem_count: 0, max_redemption_limit: null, is_unlimited: true,
    is_pinned: false, pinned_at: null, created_at: "2026-01-01T00:00:00Z",
    current_period_count: 0, recurring_type: null, recurring_start_date: null,
    last_reset_date: null, associated_id: null, ...extra,
  }
}

function seed() {
  updates.length = 0
  tables.areas = [
    { id: "a-bpl", name: "Blackpool", hide_restaurant: false },
    { id: "a-pre", name: "Preston", hide_restaurant: false },
    { id: "a-liv", name: "Liverpool", hide_restaurant: false },
    { id: "a-lon", name: "London", hide_restaurant: false },
    { id: "a-gla", name: "Glasgow", hide_restaurant: false },
    { id: "a-hid", name: "Hidden", hide_restaurant: true },
  ]
  tables.categories = []
  tables.tags = []
  tables.offer_tags = []
  tables.restaurants = [
    restaurant("tb-bpl", "Turtle Bay Blackpool", { lat: 53.8175, lng: -3.0357, areas: ["a-bpl"],
      home_is_pinned: true, home_pin_priority: 2, home_pinned_at: "2026-05-01T00:00:00Z", created_at: "2026-03-01T00:00:00Z" }),
    restaurant("tb-pre", "Turtle Bay Preston", { lat: 53.759, lng: -2.699, areas: ["a-pre"], created_at: "2026-03-02T00:00:00Z" }),
    restaurant("tb-vic", "Turtle Bay Liverpool Victoria St", { lat: 53.4078, lng: -2.987, areas: ["a-liv"],
      home_is_pinned: true, home_pin_priority: 1, home_pinned_at: "2026-05-02T00:00:00Z", created_at: "2026-03-03T00:00:00Z",
      areaPins: [{ area_id: "a-liv", is_pinned: true, priority: 1, pinned_at: "2026-06-01T00:00:00Z" }] }),
    restaurant("cwb", "City Wine Bar", { lat: 53.405, lng: -2.99, areas: ["a-liv"], created_at: "2026-03-04T00:00:00Z" }),
    restaurant("duman", "Duman Aintree", { lat: 53.4877, lng: -2.944, areas: ["a-liv"], created_at: "2026-03-05T00:00:00Z" }),
    restaurant("lon", "London Diner", { lat: 51.5074, lng: -0.1278, areas: ["a-lon"], created_at: "2026-03-06T00:00:00Z" }),
    restaurant("gla", "Glasgow Grill", { lat: 55.8642, lng: -4.2518, areas: ["a-gla"], created_at: "2026-03-07T00:00:00Z" }),
    restaurant("nocoord", "No Coords Cafe", { areas: ["a-bpl"], created_at: "2026-03-08T00:00:00Z" }),
    restaurant("hidden", "Hidden Bistro", { lat: 53.81, lng: -3.05, is_hidden: true, areas: ["a-bpl"] }),
    restaurant("pending", "Pending Pub", { lat: 53.81, lng: -3.05, status: "pending", areas: ["a-bpl"] }),
    restaurant("secret", "Secret Supper", { lat: 53.81, lng: -3.05, areas: ["a-hid"] }),
    restaurant("empty", "Empty Eatery", { lat: 53.81, lng: -3.05, areas: ["a-bpl"] }),
    restaurant("expired", "Expired Eats", { lat: 53.81, lng: -3.05, areas: ["a-bpl"] }),
  ]
  tables.offers = [
    ...["tb-bpl", "tb-pre", "tb-vic", "cwb", "duman", "lon", "gla", "nocoord", "hidden", "pending", "secret"]
      .map((rid) => offer(`o-${rid}`, rid)),
    offer("o-expired", "expired", { expiry_date: "2026-06-01T00:00:00Z" }),
  ]
}

async function call(query: Record<string, string>) {
  const res = await GET(new Request(`http://test/api/restaurants/all?${new URLSearchParams(query)}`))
  const body = await res.json()
  expect(body.success).toBe(true)
  return { res, body, names: (body.restaurants as Row[]).map((r) => r.name as string) }
}

const ELIGIBLE = [
  "Turtle Bay Blackpool", "Turtle Bay Preston", "Turtle Bay Liverpool Victoria St", "City Wine Bar",
  "Duman Aintree", "London Diner", "Glasgow Grill", "No Coords Cafe",
]
const INELIGIBLE = ["Hidden Bistro", "Pending Pub", "Secret Supper", "Empty Eatery", "Expired Eats"]
const browse = { page: "1", limit: "50", browsePinSort: "1" }

beforeEach(seed)

describe("resolveRestaurantRadiusMiles", () => {
  it("applies no radius unless the caller explicitly asks for one", () => {
    expect(resolveRestaurantRadiusMiles(null)).toBeNull()
    expect(resolveRestaurantRadiusMiles("")).toBeNull()
    expect(resolveRestaurantRadiusMiles("all")).toBeNull()
    expect(resolveRestaurantRadiusMiles(" ALL ")).toBeNull()
  })
  it("keeps explicit map distances and the existing fallback for unsupported values", () => {
    expect(resolveRestaurantRadiusMiles("10")).toBe(10)
    expect(resolveRestaurantRadiusMiles("25")).toBe(25)
    expect(resolveRestaurantRadiusMiles("7")).toBe(25)
  })
})

describe("All areas browse (restaurants page, welcome page, carousels)", () => {
  it("includes eligible restaurants within and beyond 25 miles, in London, Scotland and without coordinates", async () => {
    const { names, body } = await call(browse)
    expect([...names].sort()).toEqual([...ELIGIBLE].sort())
    expect(body.pagination.totalRestaurants).toBe(ELIGIBLE.length)
  })
  it("keeps hidden, unapproved, hidden-area, offerless and expired restaurants excluded", async () => {
    const { names } = await call(browse)
    for (const name of INELIGIBLE) expect(names).not.toContain(name)
  })
  it("ranks home-pinned restaurants by priority regardless of location", async () => {
    const { names } = await call(browse)
    expect(names.slice(0, 2)).toEqual(["Turtle Bay Liverpool Victoria St", "Turtle Bay Blackpool"])
  })
  it("Today's deals and welcome requests (no area, no distance) are not radius-limited", async () => {
    const { names } = await call({ page: "1", limit: "12", browsePinSort: "1" })
    expect(names).toEqual(expect.arrayContaining(["Turtle Bay Liverpool Victoria St", "London Diner", "Glasgow Grill"]))
  })
})

describe("global search", () => {
  it("returns every eligible Turtle Bay branch", async () => {
    const { names } = await call({ ...browse, search: "Turtle Bay" })
    expect([...names].sort()).toEqual(["Turtle Bay Blackpool", "Turtle Bay Liverpool Victoria St", "Turtle Bay Preston"])
  })
  it("finds Victoria St and City Wine Bar by name", async () => {
    expect((await call({ ...browse, search: "Victoria St" })).names).toEqual(["Turtle Bay Liverpool Victoria St"])
    expect((await call({ ...browse, search: "City Wine" })).names).toEqual(["City Wine Bar"])
  })
})

describe("area selection", () => {
  it("shows only Liverpool restaurants with the area pin first", async () => {
    const { names, body } = await call({ ...browse, area: "a-liv" })
    expect([...names].sort()).toEqual(["City Wine Bar", "Duman Aintree", "Turtle Bay Liverpool Victoria St"])
    expect(names[0]).toBe("Turtle Bay Liverpool Victoria St")
    expect(body.selectedAreaOfferCount).toBe(3)
  })
})

describe("map and explicit distance filtering", () => {
  it("applies an explicit radius around the user's location and drops restaurants without coordinates", async () => {
    const { names, body } = await call({ mapList: "1", maxDistanceMiles: "25", userLat: String(BLACKPOOL.lat), userLng: String(BLACKPOOL.lng) })
    expect([...names].sort()).toEqual(["Duman Aintree", "Turtle Bay Blackpool", "Turtle Bay Preston"])
    const distances = (body.restaurants as Row[]).map((r) => r.distanceMiles)
    expect(distances).toEqual([...distances].sort((a, b) => a - b))
  })
  it("honours a smaller explicit radius", async () => {
    const { names } = await call({ mapList: "1", maxDistanceMiles: "5", userLat: String(BLACKPOOL.lat), userLng: String(BLACKPOOL.lng) })
    expect(names).toEqual(["Turtle Bay Blackpool"])
  })
  it("maxDistanceMiles=all keeps every eligible restaurant and still attaches distances", async () => {
    const { names, body } = await call({ mapList: "1", maxDistanceMiles: "all", userLat: String(BLACKPOOL.lat), userLng: String(BLACKPOOL.lng) })
    expect([...names].sort()).toEqual([...ELIGIBLE].sort())
    const london = (body.restaurants as Row[]).find((r) => r.name === "London Diner")
    expect(london?.distanceMiles).toBeGreaterThan(150)
    expect(names.at(-1)).toBe("No Coords Cafe")
  })
})

describe("pagination and caching", () => {
  it("pages through every eligible restaurant without duplicates or gaps", async () => {
    const seen: string[] = []
    for (let page = 1; page <= 3; page++) {
      const { names, body } = await call({ ...browse, page: String(page), limit: "3" })
      seen.push(...names)
      expect(body.pagination).toMatchObject({ currentPage: page, totalPages: 3, totalRestaurants: ELIGIBLE.length, limit: 3 })
    }
    expect(seen).toHaveLength(ELIGIBLE.length)
    expect(new Set(seen).size).toBe(ELIGIBLE.length)
    expect(seen).toEqual((await call(browse)).names)
  })
  it("keeps the existing response shape and cache header", async () => {
    const { res, body } = await call(browse)
    expect(Object.keys(body).sort()).toEqual(["pagination", "restaurants", "selectedAreaOfferCount", "success"])
    expect(res.headers.get("Cache-Control")).toBe("public, s-maxage=30, stale-while-revalidate=60")
  })
})
