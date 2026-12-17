import { describe, expect, it } from "vitest"
import { categoryFacets, filterDiscovery, hasActiveFilters, type DiscoveryMerchant } from "@/lib/national/discovery"

const merchants: DiscoveryMerchant[] = [
  {
    id: "b1",
    name: "Pizza Express",
    slug: "pizza-express",
    logo_url: null,
    main_image_url: null,
    offers: [
      { id: "o1", title: "25% off mains", deal_label: "25% off", description: "Weekdays only", categories: ["pizza", "percentage-off", "weekday"] },
      { id: "o2", title: "Kids eat free", deal_label: "Free kids meal", description: null, categories: ["pizza", "kids-eat-free", "family"] },
    ],
  },
  {
    id: "b2",
    name: "Nando's",
    slug: "nandos",
    logo_url: null,
    main_image_url: null,
    offers: [
      { id: "o3", title: "Free side with any main", deal_label: "Free side", description: null, categories: ["chicken", "free-item"] },
      { id: "o4", title: "Student 20% off", deal_label: "20% off", description: null, categories: ["chicken", "percentage-off", "student"] },
    ],
  },
  { id: "b3", name: "Costa", slug: "costa", logo_url: null, main_image_url: null, offers: [
    { id: "o5", title: "Café latte £2", deal_label: "£2 latte", description: null, categories: [] },
  ] },
]

const ids = (result: ReturnType<typeof filterDiscovery>) =>
  result.matches.map((m) => [m.merchant.id, m.offers.map((o) => o.id)])

describe("big chain discovery filtering", () => {
  it("shows every live offer with no filters", () => {
    const result = filterDiscovery(merchants, { query: "", categories: [] })
    expect(result).toMatchObject({ offerCount: 5, merchantCount: 3 })
    expect(hasActiveFilters({ query: "  ", categories: [] })).toBe(false)
  })

  it("filters individual offers before grouping, keeping only matching offers per merchant", () => {
    const result = filterDiscovery(merchants, { query: "", categories: ["percentage-off"] })
    expect(ids(result)).toEqual([["b1", ["o1"]], ["b2", ["o4"]]])
    expect(result).toMatchObject({ offerCount: 2, merchantCount: 2 })
  })

  it("ORs selections within a group and ANDs across groups", () => {
    expect(ids(filterDiscovery(merchants, { query: "", categories: ["pizza", "chicken"] }))).toEqual([
      ["b1", ["o1", "o2"]],
      ["b2", ["o3", "o4"]],
    ])
    expect(ids(filterDiscovery(merchants, { query: "", categories: ["pizza", "chicken", "free-item"] }))).toEqual([
      ["b2", ["o3"]],
    ])
  })

  it("searches merchant names, titles, descriptions and category names, ignoring case and accents", () => {
    expect(ids(filterDiscovery(merchants, { query: "NANDO", categories: [] }))).toEqual([["b2", ["o3", "o4"]]])
    expect(ids(filterDiscovery(merchants, { query: "weekdays", categories: [] }))).toEqual([["b1", ["o1"]]])
    expect(ids(filterDiscovery(merchants, { query: "family", categories: [] }))).toEqual([["b1", ["o2"]]])
    expect(ids(filterDiscovery(merchants, { query: "cafe", categories: [] }))).toEqual([["b3", ["o5"]]])
    expect(ids(filterDiscovery(merchants, { query: "pizza student", categories: [] }))).toEqual([])
  })

  it("ignores unknown category keys", () => {
    expect(filterDiscovery(merchants, { query: "", categories: ["nope"] }).offerCount).toBe(5)
  })
})

describe("category facets", () => {
  it("lists only categories with live offers, in taxonomy group order, with counts", () => {
    const sections = categoryFacets(merchants, { query: "", categories: [] })
    expect(sections.map((s) => s.group)).toEqual(["food", "deal", "occasion"])
    const food = sections[0].facets.map((f) => [f.key, f.count])
    expect(food).toEqual([["pizza", 2], ["chicken", 2]])
    const all = sections.flatMap((s) => s.facets.map((f) => f.key))
    expect(all).not.toContain("burgers")
  })

  it("counts reflect search and other groups' selections but not the facet's own group", () => {
    const sections = categoryFacets(merchants, { query: "", categories: ["pizza"] })
    const food = Object.fromEntries(sections[0].facets.map((f) => [f.key, f.count]))
    expect(food).toEqual({ pizza: 2, chicken: 2 })
    const deal = Object.fromEntries(sections[1].facets.map((f) => [f.key, f.count]))
    expect(deal).toEqual({ "percentage-off": 1, "kids-eat-free": 1 })
  })

  it("keeps a selected category visible even when nothing matches, so it can be cleared", () => {
    const sections = categoryFacets(merchants, { query: "costa", categories: ["pizza"] })
    const pizza = sections.flatMap((s) => s.facets).find((f) => f.key === "pizza")
    expect(pizza).toMatchObject({ count: 0, selected: true })
  })
})
