import sharp from "sharp"
import { describe, expect, it } from "vitest"
import {
  discoverPageImages,
  headingSimilarity,
  imageHostAllowed,
  inspectOfficialImage,
  largestSrcsetUrl,
  matchImagesToOffers,
  normaliseImageHosts,
  prepareOfficialVariants,
} from "@/lib/national/automation/official-images"

const PAGE = "https://www.pizzaexpress.com/offers"
const POLICY = { allowedHost: "www.pizzaexpress.com", imageHosts: ["images.ctfassets.net"] }

// Modelled on a typical chain offers listing: navigation and footer graphics, a site-wide hero, and one card per
// promotion with its own heading, picture/srcset artwork and terms link.
const LISTING = `
<html><head><meta property="og:image" content="https://www.pizzaexpress.com/share/default.jpg"></head><body>
<header><nav>
  <a href="/"><img src="https://www.pizzaexpress.com/assets/logo.png" alt="PizzaExpress"></a>
  <img src="https://www.pizzaexpress.com/assets/icons/menu.png" alt="">
</nav></header>
<section class="hero-banner"><img src="https://images.ctfassets.net/px/hero-winter.jpg" alt="Winter at PizzaExpress"></section>
<main>
  <ul class="offer-grid">
    <li class="offer-card">
      <picture>
        <source srcset="https://images.ctfassets.net/px/festive-lunch-640.webp 640w, https://images.ctfassets.net/px/festive-lunch-1600.webp 1600w">
        <img src="https://images.ctfassets.net/px/festive-lunch-640.jpg" alt="Two courses and a drink">
      </picture>
      <h3>£12 Festive Lunch</h3>
      <p>Two courses and a drink, Monday to Friday until 4pm.</p>
      <a href="/offers/festive-lunch/terms">Terms apply</a>
    </li>
    <li class="offer-card">
      <img data-src="https://images.ctfassets.net/px/kids-eat-free.jpg" src="https://www.pizzaexpress.com/assets/placeholder.gif" alt="">
      <h3>Kids Eat Free</h3>
      <a href="/offers/kids-eat-free/terms">Terms apply</a>
    </li>
    <li class="offer-card">
      <div style="background-image: url('https://cdn.tracking.example/banner.jpg')"></div>
      <h3>Student Discount</h3>
    </li>
  </ul>
</main>
<footer>
  <img src="https://www.pizzaexpress.com/assets/app-store.png" alt="Download on the App Store">
  <img src="https://www.pizzaexpress.com/assets/visa.png" alt="Visa">
</footer>
</body></html>`

const OFFERS = [
  { offerKey: "festive", title: "£12 Festive Lunch", urls: ["https://www.pizzaexpress.com/offers/festive-lunch/terms"] },
  { offerKey: "kids", title: "Kids Eat Free", urls: ["https://www.pizzaexpress.com/offers/kids-eat-free/terms"] },
  { offerKey: "students", title: "25% off for students", urls: [] },
]

describe("official image discovery", () => {
  it("finds promotional artwork with its card and drops navigation, footer, icons and unapproved hosts", () => {
    const images = discoverPageImages({ html: LISTING, ogImage: "https://www.pizzaexpress.com/share/default.jpg", pageUrl: PAGE, policy: POLICY })
    const urls = images.map((image) => image.url)
    expect(urls).toContain("https://images.ctfassets.net/px/festive-lunch-1600.webp")
    expect(urls).toContain("https://images.ctfassets.net/px/kids-eat-free.jpg")
    expect(urls).toContain("https://images.ctfassets.net/px/hero-winter.jpg")
    expect(urls.some((url) => /logo|menu|app-store|visa|placeholder|tracking/.test(url))).toBe(false)

    const festive = images.find((image) => image.url.endsWith("festive-lunch-1600.webp"))!
    expect(festive).toMatchObject({ method: "card", heading: "£12 Festive Lunch", alt: "Two courses and a drink" })
    expect(festive.links).toContain("https://www.pizzaexpress.com/offers/festive-lunch/terms")
    expect(images.find((image) => image.url.endsWith("hero-winter.jpg"))?.method).toBe("hero")
  })

  it("matches each card image to its own promotion only", () => {
    const images = discoverPageImages({ html: LISTING, ogImage: null, pageUrl: PAGE, policy: POLICY })
    const matches = matchImagesToOffers(images, OFFERS, { pageUrl: PAGE })
    expect(matches.get("festive")).toMatchObject({ basis: "card_heading_and_link", image: { url: "https://images.ctfassets.net/px/festive-lunch-1600.webp" } })
    expect(matches.get("kids")?.image.url).toBe("https://images.ctfassets.net/px/kids-eat-free.jpg")
    // Its only card image is on an unverified host, and a listing page's hero or share image is never attributed.
    expect(matches.has("students")).toBe(false)
  })

  it("does not attribute a generic word match to the wrong promotion", () => {
    const html = `<main><div class="card"><img src="https://www.pizzaexpress.com/img/festive-dinner.jpg"><h2>Festive Dinner Menu</h2></div></main>`
    const images = discoverPageImages({ html, ogImage: null, pageUrl: PAGE, policy: POLICY })
    const matches = matchImagesToOffers(images, [OFFERS[0], { offerKey: "dinner", title: "Festive Dinner Menu", urls: [] }], { pageUrl: PAGE })
    expect(matches.get("dinner")?.image.url).toBe("https://www.pizzaexpress.com/img/festive-dinner.jpg")
    expect(matches.has("festive")).toBe(false)
  })

  it("leaves an image unmatched when a wrapper holds several promotions", () => {
    const html = `<main><section><img src="https://www.pizzaexpress.com/img/offers.jpg"><h2>£12 Festive Lunch</h2><h2>Kids Eat Free</h2></section></main>`
    const images = discoverPageImages({ html, ogImage: null, pageUrl: PAGE, policy: POLICY })
    expect(matchImagesToOffers(images, OFFERS, { pageUrl: PAGE }).size).toBe(0)
  })

  it("uses the hero or share image on a dedicated single-promotion page", () => {
    const page = "https://www.pizzaexpress.com/offers/festive-lunch"
    const withHero = discoverPageImages({
      html: `<div class="hero"><img src="https://images.ctfassets.net/px/festive-hero.jpg"></div><main><p>Terms</p></main>`,
      ogImage: "/share/festive.jpg",
      pageUrl: page,
      policy: POLICY,
    })
    expect(matchImagesToOffers(withHero, [OFFERS[0]], { pageUrl: page }).get("festive")).toMatchObject({
      basis: "single_promotion_hero",
      image: { url: "https://images.ctfassets.net/px/festive-hero.jpg" },
    })
    const shareOnly = discoverPageImages({ html: null, ogImage: "/share/festive.jpg", pageUrl: page, policy: POLICY })
    expect(matchImagesToOffers(shareOnly, [OFFERS[0]], { pageUrl: page }).get("festive")).toMatchObject({
      basis: "single_promotion_og_image",
      image: { url: "https://www.pizzaexpress.com/share/festive.jpg" },
    })
    // The same images are not attributed when the page carries more than one promotion.
    expect(matchImagesToOffers(withHero, OFFERS, { pageUrl: page }).size).toBe(0)
  })

  it("picks the largest srcset candidate", () => {
    expect(largestSrcsetUrl("a.jpg 1x, b.jpg 2x")).toBe("b.jpg")
    expect(largestSrcsetUrl("a.jpg 320w, c.jpg 1280w, b.jpg 640w")).toBe("c.jpg")
  })

  it("scores headings against titles", () => {
    expect(headingSimilarity("£12 Festive Lunch", "£12 festive lunch")).toBe(1)
    expect(headingSimilarity("Our £12 Festive Lunch is back", "£12 Festive Lunch")).toBe(0.9)
    expect(headingSimilarity("Festive Dinner Menu", "£12 Festive Lunch")).toBeLessThan(0.75)
  })
})

describe("image host policy", () => {
  it("accepts only exact verified hostnames", () => {
    expect(normaliseImageHosts(["Images.CTFAssets.net."])).toEqual({ ok: true, hosts: ["images.ctfassets.net"] })
    for (const bad of [["*.ctfassets.net"], ["https://images.ctfassets.net"], ["images.ctfassets.net/path"], ["10.0.0.1"], ["localhost"], ["a.com:8080"]]) {
      expect(normaliseImageHosts(bad).ok).toBe(false)
    }
    expect(normaliseImageHosts(Array.from({ length: 6 }, (_, i) => `cdn${i}.example.com`)).ok).toBe(false)
    expect(imageHostAllowed("images.ctfassets.net", POLICY)).toBe(true)
    expect(imageHostAllowed("evil.images.ctfassets.net", POLICY)).toBe(false)
    expect(imageHostAllowed("ctfassets.net", POLICY)).toBe(false)
    expect(imageHostAllowed("pizzaexpress.com", POLICY)).toBe(false)
  })
})

async function artwork(width: number, height: number, flat = false) {
  const base = sharp({ create: { width, height, channels: 3, background: { r: 200, g: 30, b: 40 } } })
  if (flat) return base.png().toBuffer()
  const stripe = await sharp({ create: { width: Math.floor(width / 2), height, channels: 3, background: { r: 250, g: 250, b: 250 } } }).png().toBuffer()
  return base.composite([{ input: stripe, left: 0, top: 0 }]).png().toBuffer()
}

describe("downloaded image checks and variants", () => {
  it("rejects tiny, extreme, blank and unreadable images", async () => {
    expect(await inspectOfficialImage(await artwork(200, 200))).toMatchObject({ ok: false, code: "too_small" })
    expect(await inspectOfficialImage(await artwork(2400, 400))).toMatchObject({ ok: false, code: "wrong_shape" })
    expect(await inspectOfficialImage(await artwork(1200, 600, true))).toMatchObject({ ok: false, code: "blank" })
    expect(await inspectOfficialImage(Buffer.from("not an image"))).toMatchObject({ ok: false, code: "unreadable" })
    expect(await inspectOfficialImage(await artwork(1600, 900))).toMatchObject({ ok: true, width: 1600, height: 900 })
  })

  it("resizes without cropping and produces a smaller mobile variant", async () => {
    const { large, small } = await prepareOfficialVariants(await artwork(2000, 1500))
    expect([large.width, large.height]).toEqual([1280, 960])
    expect([small.width, small.height]).toEqual([640, 480])
    expect(small.bytes).toBeLessThan(large.bytes)
    expect((await sharp(large.buffer).metadata()).format).toBe("webp")
  })

  it("never enlarges a smaller original", async () => {
    const { large, small } = await prepareOfficialVariants(await artwork(800, 600))
    expect([large.width, large.height]).toEqual([800, 600])
    expect([small.width, small.height]).toEqual([640, 480])
  })
})
