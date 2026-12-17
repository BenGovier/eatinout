import { describe, expect, it, vi } from "vitest"
import {
  MAX_IMAGE_DOWNLOADS_PER_SCAN,
  mergeOffersForMatching,
  offersFromCandidates,
  syncOfficialImages,
  type ImageSyncStore,
} from "@/lib/national/automation/image-sync"
import { imageHostAllowed, normaliseImageHosts } from "@/lib/national/automation/image-hosts"
import { planSourceChange, type OfferSource } from "@/lib/national/automation/sources"
import { distinctDealLabel, publicImageUrl } from "@/lib/national/public-offer"

const SOURCE_ID = "11111111-1111-4111-8111-111111111111"
const PAGE_URL = "https://www.pizzaexpress.com/offers"

const PAGE_HTML = `
<html><body>
<ul>
  <li class="offer-card">
    <img src="https://images.ctfassets.net/px/festive-lunch.jpg" alt="Two courses and a drink">
    <h3>£12 Festive Lunch</h3>
    <a href="/offers/festive-lunch/terms">Terms apply</a>
  </li>
  <li class="offer-card">
    <img src="https://images.ctfassets.net/px/kids-eat-free.jpg" alt="">
    <h3>Kids Eat Free</h3>
    <a href="/offers/kids-eat-free/terms">Terms apply</a>
  </li>
</ul>
</body></html>`

const OFFERS = [
  { offerKey: "festive", title: "£12 Festive Lunch", urls: ["https://www.pizzaexpress.com/offers/festive-lunch/terms"] },
  { offerKey: "kids", title: "Kids Eat Free", urls: ["https://www.pizzaexpress.com/offers/kids-eat-free/terms"] },
]

type StoreOptions = {
  reuse?: boolean
  imageHosts?: string[]
  previousImageId?: string | null
  urlChanged?: boolean
  contentChanged?: boolean
  fetchResult?: Awaited<ReturnType<ImageSyncStore["fetchAndStore"]>>
  setResult?: string
  liveOffers?: typeof OFFERS
}

function fakeStore(options: StoreOptions = {}) {
  const store: ImageSyncStore = {
    source: vi.fn(async () => ({
      id: SOURCE_ID,
      brand_id: "pizzaexpress",
      allowed_host: "www.pizzaexpress.com",
      image_hosts: options.imageHosts ?? ["images.ctfassets.net"],
      image_reuse_authorised: options.reuse ?? true,
    })),
    liveOffers: vi.fn(async () => options.liveOffers ?? OFFERS),
    observe: vi.fn(async ({ offerKey }) => ({
      observationId: `obs-${offerKey}`,
      urlChanged: options.urlChanged ?? false,
      contentSha256: null,
      imageId: options.previousImageId ?? null,
    })),
    fetchAndStore: vi.fn(async ({ url }) =>
      options.fetchResult ?? { ok: true as const, imageId: `img-${url.split("/").pop()}`, contentSha256: "a".repeat(64) },
    ),
    attach: vi.fn(async () => options.contentChanged ?? false),
    setOfferImage: vi.fn(async () => options.setResult ?? "updated"),
  }
  return store
}

const page = { html: PAGE_HTML, ogImage: null, pageUrl: PAGE_URL }

describe("official image sync during source scans", () => {
  it("records provenance for every match but stores one image for the merchant and never attaches it to offers", async () => {
    const store = fakeStore()
    const summary = await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: OFFERS })

    expect(summary.matched).toBe(2)
    expect(store.observe).toHaveBeenCalledTimes(2)
    expect(store.fetchAndStore).toHaveBeenCalledTimes(1)
    expect(store.attach).toHaveBeenCalledWith("obs-festive", "a".repeat(64), "img-festive-lunch.jpg")
    expect(store.setOfferImage).not.toHaveBeenCalled()
    expect(summary.offersUpdated).toBe(0)
    expect(summary.outcomes).toEqual({ festive: "stored", kids: "download_cap" })
  })

  it("reuses an image already stored for an unchanged URL without downloading it again", async () => {
    const store = fakeStore({ previousImageId: "img-stored" })
    const summary = await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: OFFERS })

    expect(store.fetchAndStore).not.toHaveBeenCalled()
    expect(store.setOfferImage).not.toHaveBeenCalled()
    expect(summary.outcomes).toEqual({ festive: "unchanged", kids: "unchanged" })
  })

  it("only records provenance when the source has not authorised image reuse", async () => {
    const store = fakeStore({ reuse: false })
    const summary = await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: OFFERS })

    expect(store.observe).toHaveBeenCalledTimes(2)
    expect(store.fetchAndStore).not.toHaveBeenCalled()
    expect(store.setOfferImage).not.toHaveBeenCalled()
    expect(summary.outcomes).toEqual({ festive: "recorded_only", kids: "recorded_only" })
  })

  it("ignores images on hosts that were never approved", async () => {
    const store = fakeStore({ imageHosts: [] })
    const summary = await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: OFFERS })

    expect(store.fetchAndStore).not.toHaveBeenCalled()
    expect(store.setOfferImage).not.toHaveBeenCalled()
    expect(summary.offersUpdated).toBe(0)
  })

  it("detects new artwork at a new URL and changed artwork at the same URL", async () => {
    const store = fakeStore({ urlChanged: true, contentChanged: true })
    const summary = await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: OFFERS })

    expect(summary.urlChanges).toBe(2)
    expect(summary.contentChanges).toBe(1)
    expect(store.attach).toHaveBeenCalledWith("obs-festive", "a".repeat(64), "img-festive-lunch.jpg")
  })

  it("runs on unchanged pages using the live offers when no fresh candidates were extracted", async () => {
    const store = fakeStore()
    await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: null })

    expect(store.liveOffers).toHaveBeenCalledWith(SOURCE_ID)
    expect(store.fetchAndStore).toHaveBeenCalledTimes(1)
    expect(store.setOfferImage).not.toHaveBeenCalled()
  })

  it("keeps the existing image when a download fails or the artwork is rejected", async () => {
    for (const code of ["download_failed", "rejected_image"] as const) {
      const store = fakeStore({ previousImageId: "img-old", urlChanged: true, fetchResult: { ok: false, code } })
      const summary = await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: OFFERS })

      expect(store.setOfferImage).not.toHaveBeenCalled()
      expect(store.attach).not.toHaveBeenCalled()
      expect(summary.outcomes.festive).toBe(code)
    }
  })

  it("contains a storage error to one offer and carries on with the rest", async () => {
    const store = fakeStore()
    vi.mocked(store.observe).mockRejectedValueOnce(new Error("database unavailable"))
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {})
    const summary = await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: OFFERS })
    errorLog.mockRestore()

    expect(Object.values(summary.outcomes)).toContain("error")
    expect(summary.downloaded).toBe(1)
  })

  it("does nothing when the page has no images or no offers", async () => {
    const empty = fakeStore()
    await syncOfficialImages(empty, { sourceId: SOURCE_ID, page: { ...page, html: "<html></html>" }, offers: OFFERS })
    expect(empty.observe).not.toHaveBeenCalled()

    const noOffers = fakeStore({ liveOffers: [] })
    await syncOfficialImages(noOffers, { sourceId: SOURCE_ID, page, offers: null })
    expect(noOffers.observe).not.toHaveBeenCalled()
  })

  it("does nothing when the source no longer exists", async () => {
    const store = fakeStore()
    vi.mocked(store.source).mockResolvedValueOnce(null)
    const summary = await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: OFFERS })
    expect(summary.discovered).toBe(0)
    expect(store.observe).not.toHaveBeenCalled()
  })

  it("caps new downloads per scan and never attaches images to offers", async () => {
    const cards = Array.from({ length: MAX_IMAGE_DOWNLOADS_PER_SCAN + 2 }, (_, i) => `
      <li class="offer-card">
        <img src="https://images.ctfassets.net/px/deal-${i}.jpg" alt="">
        <h3>Deal number ${i} special</h3>
        <a href="/offers/deal-${i}/terms">Terms</a>
      </li>`).join("")
    const offers = Array.from({ length: MAX_IMAGE_DOWNLOADS_PER_SCAN + 2 }, (_, i) => ({
      offerKey: `deal-${i}`,
      title: `Deal number ${i} special`,
      urls: [`https://www.pizzaexpress.com/offers/deal-${i}/terms`],
    }))
    const store = fakeStore()
    const summary = await syncOfficialImages(store, {
      sourceId: SOURCE_ID,
      page: { ...page, html: `<html><body><ul>${cards}</ul></body></html>` },
      offers,
    })

    expect(MAX_IMAGE_DOWNLOADS_PER_SCAN).toBe(1)
    expect(store.fetchAndStore).toHaveBeenCalledTimes(Math.min(summary.matched, MAX_IMAGE_DOWNLOADS_PER_SCAN))
    if (summary.matched > MAX_IMAGE_DOWNLOADS_PER_SCAN) {
      expect(Object.values(summary.outcomes)).toContain("download_cap")
    }
    expect(store.setOfferImage).not.toHaveBeenCalled()
  })

  it("builds matching input from fresh candidates using only promotion-specific URLs", () => {
    const offers = offersFromCandidates([
      {
        offer_key: "festive",
        extracted: {
          title: "£12 Festive Lunch",
          redemption_url: "https://www.pizzaexpress.com/book",
          terms_source_url: "https://www.pizzaexpress.com/offers/festive-lunch/terms",
        },
      },
      { offer_key: "kids", extracted: { title: "Kids Eat Free", redemption_url: null } },
    ])
    expect(offers[0]).toMatchObject({ offerKey: "festive", title: "£12 Festive Lunch" })
    expect(offers[0].urls).toContain("https://www.pizzaexpress.com/offers/festive-lunch/terms")
    expect(offers[1].urls).toEqual([])
  })
})

describe("approved image hosts", () => {
  it("normalises exact hostnames and rejects wildcards, schemes and overflow", () => {
    expect(normaliseImageHosts(["Images.CTFassets.net", "images.ctfassets.net"])).toEqual({
      ok: true,
      hosts: ["images.ctfassets.net"],
    })
    expect(normaliseImageHosts(["*.ctfassets.net"]).ok).toBe(false)
    expect(normaliseImageHosts(["https://images.ctfassets.net"]).ok).toBe(false)
    expect(normaliseImageHosts(["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"]).ok).toBe(false)
  })

  it("always allows the page host and only the listed extra hosts", () => {
    const policy = { allowedHost: "www.pizzaexpress.com", imageHosts: ["images.ctfassets.net"] }
    expect(imageHostAllowed("www.pizzaexpress.com", policy)).toBe(true)
    expect(imageHostAllowed("images.ctfassets.net", policy)).toBe(true)
    expect(imageHostAllowed("evil.ctfassets.net", policy)).toBe(false)
    expect(imageHostAllowed("cdn.tracking.example", policy)).toBe(false)
  })
})

describe("source image policy changes", () => {
  const NOW = new Date("2026-12-08T12:00:00Z")
  const base = {
    id: SOURCE_ID,
    brand_id: "pizzaexpress",
    url: PAGE_URL,
    allowed_host: "www.pizzaexpress.com",
    permission_verified: true,
    verified_at: "2026-12-01T00:00:00Z",
    image_reuse_authorised: false,
    image_hosts: [],
  } as unknown as OfferSource

  it("saves approved hosts without the page host", () => {
    const result = planSourceChange(
      base,
      { action: "image_policy", image_hosts: ["images.ctfassets.net", "www.pizzaexpress.com"] },
      "admin-1",
      NOW,
    )
    expect(result).toEqual({
      ok: true,
      plan: {
        action: "image_policy",
        changes: { image_hosts: ["images.ctfassets.net"] },
        auditAction: "source.image_policy_updated",
      },
    })
  })

  it("authorises reuse only once source permission is recorded", () => {
    expect(planSourceChange(base, { action: "image_policy", image_reuse_authorised: true }, "admin-1", NOW).ok).toBe(true)

    const unverified = { ...base, permission_verified: false, verified_at: null } as OfferSource
    const blocked = planSourceChange(unverified, { action: "image_policy", image_reuse_authorised: true }, "admin-1", NOW)
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) expect(blocked.errors.image_reuse_authorised).toMatch(/permission/i)
  })

  it("rejects unrelated fields and empty updates", () => {
    const extra = planSourceChange(base, { action: "image_policy", status: "active" }, "admin-1", NOW)
    expect(extra.ok).toBe(false)
    const empty = planSourceChange(base, { action: "image_policy" }, "admin-1", NOW)
    expect(empty.ok).toBe(false)
  })
})

describe("public offers without images", () => {
  it("accepts only https images and treats missing images as a valid fallback", () => {
    expect(publicImageUrl("https://cdn.example.com/a.jpg")).toBe("https://cdn.example.com/a.jpg")
    expect(publicImageUrl("http://cdn.example.com/a.jpg")).toBeNull()
    expect(publicImageUrl("javascript:alert(1)")).toBeNull()
    expect(publicImageUrl("")).toBeNull()
    expect(publicImageUrl(null)).toBeNull()
  })

  it("does not repeat a price or deal already stated in the title", () => {
    expect(distinctDealLabel("2 for £10 pizzas", "2 for £10")).toBeNull()
    expect(distinctDealLabel("£12 Festive Lunch", "£12")).toBeNull()
    expect(distinctDealLabel("Festive Lunch", "Two courses for £12")).toBe("Two courses for £12")
    expect(distinctDealLabel("Kids Eat Free", "")).toBeNull()
  })
})

describe("official image discovery diagnostics", () => {
  it("matches against known promotions even when the unchanged page produced no fresh candidates", async () => {
    const store = fakeStore()
    const summary = await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: [] })

    expect(store.liveOffers).toHaveBeenCalledWith(SOURCE_ID)
    expect(summary.offersConsidered).toBe(2)
    expect(summary.matched).toBe(2)
    expect(summary.observationsSaved).toBe(2)
    expect(summary.downloaded).toBe(1)
    expect(summary.stopReason).toBeNull()
  })

  it("merges fresh candidates with published offers and pending candidates without duplicating a promotion", () => {
    const merged = mergeOffersForMatching(
      [{ offerKey: "festive", title: "£12 Festive Lunch", urls: [] }],
      [
        { offerKey: "festive", title: "£12 Festive Lunch", urls: ["https://www.pizzaexpress.com/offers/festive-lunch/terms"] },
        { offerKey: "kids", title: "Kids Eat Free", urls: [] },
      ],
    )
    expect(merged.map((o) => o.offerKey)).toEqual(["festive", "kids"])
    expect(merged[0].urls).toEqual(["https://www.pizzaexpress.com/offers/festive-lunch/terms"])
  })

  it("reports images on an unapproved CDN host without downloading or observing them", async () => {
    const store = fakeStore({ imageHosts: [] })
    const summary = await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: OFFERS })

    expect(summary.found).toBe(2)
    expect(summary.filtered).toBe(2)
    expect(summary.unrecognisedHosts).toEqual(["images.ctfassets.net"])
    expect(summary.discovered).toBe(0)
    expect(summary.stopReason).toBe("all_images_filtered")
    expect(store.observe).not.toHaveBeenCalled()
    expect(store.fetchAndStore).not.toHaveBeenCalled()
  })

  it("reads artwork from the raw page HTML when main-content HTML omits it", async () => {
    const store = fakeStore()
    const summary = await syncOfficialImages(store, {
      sourceId: SOURCE_ID,
      page: { html: "<main><p>Offers</p></main>", rawHtml: PAGE_HTML, ogImage: null, pageUrl: PAGE_URL },
      offers: OFFERS,
    })
    expect(summary.matched).toBe(2)
  })

  it("names the reason discovery stopped", async () => {
    const noHtml = await syncOfficialImages(fakeStore(), {
      sourceId: SOURCE_ID,
      page: { html: null, rawHtml: null, ogImage: null, pageUrl: PAGE_URL },
      offers: OFFERS,
    })
    expect(noHtml.stopReason).toBe("no_page_html")

    const noImages = await syncOfficialImages(fakeStore(), {
      sourceId: SOURCE_ID,
      page: { html: "<p>No artwork</p>", ogImage: null, pageUrl: PAGE_URL },
      offers: OFFERS,
    })
    expect(noImages.stopReason).toBe("no_images_found")

    const noOffers = await syncOfficialImages(fakeStore({ liveOffers: [] }), { sourceId: SOURCE_ID, page, offers: null })
    expect(noOffers.stopReason).toBe("no_offers")

    const noMatches = await syncOfficialImages(fakeStore({ liveOffers: [] }), {
      sourceId: SOURCE_ID,
      page,
      offers: [{ offerKey: "other", title: "Bottomless Brunch Weekend", urls: [] }],
    })
    expect(noMatches.matched).toBe(0)
    expect(noMatches.stopReason).toBe("no_matches")
  })

  it("contains store failures and reports them instead of throwing", async () => {
    const store = fakeStore()
    store.liveOffers = vi.fn(async () => {
      throw new Error("database unavailable")
    })
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {})
    const summary = await syncOfficialImages(store, { sourceId: SOURCE_ID, page, offers: OFFERS })
    errorLog.mockRestore()

    expect(summary.stopReason).toBe("error")
    expect(store.setOfferImage).not.toHaveBeenCalled()
  })
})
