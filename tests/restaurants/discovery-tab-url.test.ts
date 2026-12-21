import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { HOME_ROUTES } from "@/components/homepage/routes"
import {
  DEFAULT_DISCOVERY_TAB,
  discoveryTabFromParam,
  discoveryTabHref,
  resolveDiscoveryTab,
  withDiscoveryTab,
} from "@/lib/restaurants/discovery-tab-url"

function tabForHref(href: string, saved: string | null = null) {
  const url = new URL(href, "https://eatinout.test")
  expect(url.pathname).toBe("/restaurants")
  return resolveDiscoveryTab({ search: url.search, hash: url.hash, saved })
}

const readSource = (relative: string) => readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), "utf8")

describe("homepage navigation journeys", () => {
  it("Explore free offers opens the Big chain offers tab", () => {
    const hero = readSource("components/homepage/home-hero.tsx")
    expect(hero).toMatch(/href=\{HOME_ROUTES\.national\}/)
    expect(hero).toContain("Explore free offers")
    expect(tabForHref(HOME_ROUTES.national)).toBe("chains")
  })

  it("Big chain offers opens the Big chain offers tab", () => {
    const header = readSource("components/homepage/home-header.tsx")
    expect(header).toMatch(/href: HOME_ROUTES\.national, label: "Big chain offers"/)
    expect(tabForHref(HOME_ROUTES.national)).toBe("chains")
  })

  it("Independent offers opens the Members (independent) tab", () => {
    const header = readSource("components/homepage/home-header.tsx")
    expect(header).toMatch(/href: HOME_ROUTES\.local, label: "Independent offers"/)
    expect(tabForHref(HOME_ROUTES.local)).toBe("independent")
  })

  it("category cards use the same destinations", () => {
    const cards = readSource("components/homepage/category-routes.tsx")
    expect(cards).toContain("href: HOME_ROUTES.national")
    expect(cards).toContain("href: HOME_ROUTES.local")
  })

  it("a tab remembered from earlier in the session never overrides an explicit link", () => {
    expect(tabForHref(HOME_ROUTES.national, "independent")).toBe("chains")
    expect(tabForHref(HOME_ROUTES.local, "chains")).toBe("independent")
  })
})

describe("resolveDiscoveryTab", () => {
  it("defaults to Big chain offers for a plain /restaurants visit", () => {
    expect(resolveDiscoveryTab({ search: "", hash: "", saved: null })).toBe(DEFAULT_DISCOVERY_TAB)
    expect(DEFAULT_DISCOVERY_TAB).toBe("chains")
  })

  it("restores the remembered tab for a plain /restaurants visit", () => {
    expect(resolveDiscoveryTab({ search: "", hash: "", saved: "independent" })).toBe("independent")
  })

  it("ignores unknown parameter and stored values", () => {
    expect(resolveDiscoveryTab({ search: "?tab=exclusive", hash: "", saved: "existing" })).toBe("chains")
    expect(discoveryTabFromParam("")).toBeNull()
  })

  it("accepts members, independent and chains in any case", () => {
    expect(discoveryTabFromParam("Members")).toBe("independent")
    expect(discoveryTabFromParam("independent")).toBe("independent")
    expect(discoveryTabFromParam(" CHAINS ")).toBe("chains")
  })

  it("maps the legacy #big-brands anchor to Big chain offers", () => {
    expect(tabForHref("/restaurants#big-brands", "independent")).toBe("chains")
  })

  it("lets the URL parameter win over the legacy anchor", () => {
    expect(tabForHref("/restaurants?tab=members#big-brands")).toBe("independent")
  })
})

describe("URL kept in sync for refresh, sharing and Back", () => {
  it("builds shareable links for each tab", () => {
    expect(discoveryTabHref("chains")).toBe("/restaurants?tab=chains")
    expect(discoveryTabHref("independent")).toBe("/restaurants?tab=members")
  })

  it("round-trips: a URL written for a tab resolves back to that tab", () => {
    for (const tab of ["chains", "independent"] as const) {
      const href = withDiscoveryTab({ pathname: "/restaurants", search: "", hash: "" }, tab)
      expect(tabForHref(href)).toBe(tab)
    }
  })

  it("preserves other query parameters and non-legacy anchors", () => {
    expect(withDiscoveryTab({ pathname: "/restaurants", search: "?area=leeds&tab=chains", hash: "#local-deals-heading" }, "independent")).toBe(
      "/restaurants?area=leeds&tab=members#local-deals-heading",
    )
  })

  it("drops the legacy #big-brands anchor once the tab parameter is written", () => {
    expect(withDiscoveryTab({ pathname: "/restaurants", search: "", hash: "#big-brands" }, "chains")).toBe("/restaurants?tab=chains")
  })
})

describe("/restaurants page wiring", () => {
  const page = readSource("app/(app)/restaurants/page.tsx")

  it("resolves the tab from the URL, restores it on Back/forward and bfcache, and replaces history on switch", () => {
    expect(page).toContain("resolveDiscoveryTab(")
    expect(page).toContain('addEventListener("popstate"')
    expect(page).toContain('addEventListener("pageshow"')
    expect(page).toContain("window.history.replaceState(")
    expect(page).not.toContain("window.history.pushState(")
  })

  it("still renders both existing panels, unchanged", () => {
    expect(page).toContain("<BigChainDiscovery />")
    expect(page).toContain('hidden={activeTab !== "chains"}')
    expect(page).toContain('hidden={activeTab !== "independent"}')
    expect(page).toContain('if (activeTabRef.current !== "independent") return')
  })

  it("does not introduce the Existing vs Exclusive classification", () => {
    for (const source of [page, readSource("lib/restaurants/discovery-tab-url.ts"), readSource("components/homepage/routes.ts")]) {
      expect(source).not.toMatch(/\bExclusive\b.*\bExisting\b|\bExisting\b.*\bExclusive\b|offer_classification|isExclusive/)
    }
  })
})
