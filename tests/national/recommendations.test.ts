import { describe, expect, it } from "vitest"
import type { DiscoveryMerchant } from "@/lib/national/discovery"
import { displayCategories, recommendMerchants } from "@/lib/national/recommendations"

function merchant(id: string, name: string, offers: [string, string[]][]): DiscoveryMerchant {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    logo_url: null,
    main_image_url: null,
    offers: offers.map(([offerId, categories]) => ({
      id: offerId,
      title: `${name} ${offerId}`,
      deal_label: "20% off",
      description: null,
      categories,
    })),
  }
}

const catalogue = [
  merchant("pe", "Pizza Express", [["pe1", ["pizza", "italian", "percentage-off"]]]),
  merchant("zz", "Zizzi", [
    ["zz1", ["italian", "weekday"]],
    ["zz2", ["burgers"]],
  ]),
  merchant("dom", "Dominos", [["dom1", ["pizza", "italian"]]]),
  merchant("bk", "Burger King", [["bk1", ["burgers"]]]),
  merchant("cafe", "Cafe Deal", [["c1", ["percentage-off"]]]),
]

describe("recommendMerchants", () => {
  it("ranks merchants by shared stored categories and excludes the current merchant", () => {
    const result = recommendMerchants(catalogue, "pe")
    expect(result.map((m) => m.id)).toEqual(["dom", "zz", "cafe"])
  })

  it("leaves out merchants with no shared category", () => {
    expect(recommendMerchants(catalogue, "pe").some((m) => m.id === "bk")).toBe(false)
  })

  it("uses only matching offers as headlines while keeping the full live count", () => {
    const zizzi = recommendMerchants(catalogue, "pe").find((m) => m.id === "zz")
    expect(zizzi?.headline_offers.map((o) => o.id)).toEqual(["zz1"])
    expect(zizzi?.live_offer_count).toBe(2)
  })

  it("returns nothing when the current merchant has no classified offers", () => {
    const unclassified = [...catalogue, merchant("new", "New Place", [["n1", []]])]
    expect(recommendMerchants(unclassified, "new")).toEqual([])
    expect(recommendMerchants(catalogue, "missing")).toEqual([])
  })

  it("respects the limit", () => {
    expect(recommendMerchants(catalogue, "pe", 1)).toHaveLength(1)
  })
})

describe("displayCategories", () => {
  it("shows cuisine and occasion names but not deal types or unknown keys", () => {
    expect(displayCategories(["percentage-off", "weekday", "pizza", "unknown"])).toEqual(["Pizza", "Weekday"])
  })
})
