import { describe, expect, it } from "vitest"
import { extractLinks, findClaimLink, findTermsLink, parseOfferDate, verifyOffer, type ModelOffer } from "@/lib/national/automation/extraction"
import { normaliseContent } from "@/lib/national/automation/fingerprint"

const PAGE_URL = "https://www.pizzaexpress.com/terms-and-conditions/christmas-starter-and-main-for-20"
const HOST = "www.pizzaexpress.com"

// Captured shape of an offer-specific terms page: a promotional price, a start date in UK long form,
// numbered conditions and a booking link. Wording is representative, not copied.
const FIXTURE = `# Christmas starter and main for £20

Enjoy a festive starter and main from our Christmas menu for just £20 per person.

[Book a table](https://www.pizzaexpress.com/book-a-table)

## Terms and conditions

1. The offer is available from Monday 3rd November 2026 until 24 December 2026.
2. The offer is valid for dine-in only at participating restaurants in England and Wales.
3. One starter and one main per person from the Christmas menu.
4. Not available in conjunction with any other offer or discount.
5. Excludes sides, desserts and drinks.
`

const field = <T,>(value: T | null, evidence: string | null = null) => ({ value, evidence })

function modelOffer(overrides: Partial<ModelOffer> = {}): ModelOffer {
  return {
    title: field("Christmas starter and main for £20", "Christmas starter and main for £20"),
    deal_label: field<string>(null),
    description: field(
      "Enjoy a festive starter and main from our Christmas menu for just £20 per person.",
      "Enjoy a festive starter and main from our Christmas menu for just £20 per person.",
    ),
    discount_percent: field<number>(null),
    promotional_price: field("20", "for just £20 per person"),
    voucher_code: field<string>(null),
    start_date: field("3 November 2026", "available from Monday 3rd November 2026"),
    expiry_date: field("24 December 2026", "until 24 December 2026"),
    terms: field(
      "The offer is valid for dine-in only at participating restaurants in England and Wales.\nOne starter and one main per person from the Christmas menu.\nNot available in conjunction with any other offer or discount.\nExcludes sides, desserts and drinks.",
      null,
    ),
    location_restrictions: field("Participating restaurants in England and Wales", "participating restaurants in England and Wales"),
    eligible_customers: field<string>(null),
    redemption_method: field<"link" | "code" | "link_and_code" | "unknown">("unknown"),
    redemption_url: field<string>(null),
    ...overrides,
  }
}

function ctx(markdown = FIXTURE) {
  return {
    brandId: "11111111-1111-4111-8111-111111111111",
    normalisedContent: normaliseContent(markdown),
    rawContent: markdown,
    allowedHost: HOST,
    pageUrl: PAGE_URL,
    links: extractLinks(markdown, PAGE_URL),
  }
}

describe("extraction from a captured offer terms page", () => {
  it("populates every publication field from verified evidence", () => {
    const result = verifyOffer(modelOffer(), ctx())
    expect(result).not.toBeNull()
    const extracted = result!.extracted
    expect(extracted.deal_label).toBe("£20")
    expect(extracted.starts_on).toBe("2026-11-03")
    expect(extracted.ends_on).toBe("2026-12-24")
    expect(extracted.terms).toContain("dine-in only")
    expect(extracted.terms).toContain("Excludes sides, desserts and drinks.")
    expect(extracted.redemption_method).toBe("link")
    expect(extracted.redemption_url).toBe("https://www.pizzaexpress.com/book-a-table")
    expect(extracted.voucher_code).toBeNull()
    expect(extracted.missing_fields).toEqual([])
    expect(extracted.unsupported_fields).toEqual([])
    expect(extracted.derived_fields).toEqual(expect.arrayContaining(["deal_label", "redemption_method", "redemption_url"]))
  })

  it("does not invent a deal label when neither a price nor a discount is verified", () => {
    const result = verifyOffer(modelOffer({ promotional_price: field<string>(null) }), ctx())
    expect(result?.extracted.deal_label ?? null).toBeNull()
  })

  it("rejects a terms point that does not appear on the page", () => {
    const result = verifyOffer(
      modelOffer({
        terms: field("Free dessert for every guest.\nExcludes sides, desserts and drinks.", null),
      }),
      ctx(),
    )
    expect(result?.extracted.terms ?? "").not.toContain("Free dessert")
  })

  it("does not invent a voucher code or a link when the page offers neither", () => {
    const noLink = FIXTURE.replace("[Book a table](https://www.pizzaexpress.com/book-a-table)", "")
    const result = verifyOffer(modelOffer({ voucher_code: field("XMAS20", "XMAS20") }), ctx(noLink))
    expect(result?.extracted.voucher_code ?? null).toBeNull()
    expect(result?.extracted.redemption_url ?? null).not.toBe("https://www.pizzaexpress.com/book-a-table")
  })

  it("ignores booking links on another host", () => {
    const offHost = FIXTURE.replace("https://www.pizzaexpress.com/book-a-table", "https://booking.example/pizza")
    const result = verifyOffer(modelOffer(), ctx(offHost))
    expect(result?.extracted.redemption_url ?? null).not.toBe("https://booking.example/pizza")
  })
})

describe("UK date parsing", () => {
  it.each([
    ["3 November 2026", "2026-11-03"],
    ["Monday 3rd November 2026", "2026-11-03"],
    ["3rd of Nov 2026", "2026-11-03"],
    ["03/11/2026", "2026-11-03"],
    ["2026-11-03", "2026-11-03"],
    ["31/02/2026", null],
    ["soon", null],
  ])("%s -> %s", (input, expected) => {
    expect(parseOfferDate(input)).toBe(expected)
  })
})

describe("terms link discovery", () => {
  it("does not follow links from a page that is itself a terms page", () => {
    expect(findTermsLink(FIXTURE, PAGE_URL, HOST)).toBeNull()
  })

  it("follows an offer-specific terms link on the approved host only", () => {
    const offerPage = `# Christmas deal\n[Offer terms and conditions](/terms-and-conditions/christmas)\n[Terms](https://evil.example/terms)`
    expect(findTermsLink(offerPage, "https://www.pizzaexpress.com/offers/christmas", HOST)?.url).toBe(
      "https://www.pizzaexpress.com/terms-and-conditions/christmas",
    )
  })
})

// Captured shape of a brand offers listing page: several promotional cards, each with an image wrapped inside a
// "Download offer" link to that promotion's own claim form. Wording and paths are representative.
const LISTING_URL = "https://www.examplegrill.co.uk/offers"
const LISTING_HOST = "www.examplegrill.co.uk"
const LISTING = `# Offers

## Christmas starter and main for £20

Enjoy a festive starter and main for just £20 per person. Available from 3 November 2026 until 24 December 2026.

[![Christmas starter and main](https://cdn.examplegrill.co.uk/img/xmas.jpg)
Download offer](/offers/christmas-starter-and-main-for-20/claim)

## £12 festive lunch

Two courses at lunchtime for just £12. Available from 3 November 2026 until 24 December 2026.

[Download offer](https://www.examplegrill.co.uk/offers/12-festive-lunch/claim)

## Classic pizzas for £9.99

Any classic pizza for just £9.99. Available from 1 December 2026 until 31 January 2027.

[Download offer](https://www.examplegrill.co.uk/offers/9-99-classic-pizzas/claim)

[Order a gift card](https://giftcards.example.com/examplegrill)
`

function listingCtx(markdown = LISTING) {
  return {
    brandId: "22222222-2222-4222-8222-222222222222",
    normalisedContent: normaliseContent(markdown),
    rawContent: markdown,
    allowedHost: LISTING_HOST,
    pageUrl: LISTING_URL,
    links: extractLinks(markdown, LISTING_URL),
  }
}

describe("redemption link extraction", () => {
  it("keeps the real destination of a link that wraps an image", () => {
    const links = extractLinks(LISTING, LISTING_URL)
    expect(links.map((link) => link.url)).toContain("https://www.examplegrill.co.uk/offers/christmas-starter-and-main-for-20/claim")
    expect(links.map((link) => link.url)).not.toContain("https://cdn.examplegrill.co.uk/img/xmas.jpg")
    expect(links.find((link) => link.url.endsWith("christmas-starter-and-main-for-20/claim"))?.text).toMatch(/Download offer/)
  })

  it("matches each promotional card to its own claim destination", () => {
    const c = listingCtx()
    expect(findClaimLink("Christmas starter and main for £20", c)?.url).toBe("https://www.examplegrill.co.uk/offers/christmas-starter-and-main-for-20/claim")
    expect(findClaimLink("£12 festive lunch", c)?.url).toBe("https://www.examplegrill.co.uk/offers/12-festive-lunch/claim")
    expect(findClaimLink("Classic pizzas for £9.99", c)?.url).toBe("https://www.examplegrill.co.uk/offers/9-99-classic-pizzas/claim")
  })

  it("refuses to guess when no claim link matches the promotion", () => {
    expect(findClaimLink("Bottomless brunch", listingCtx())).toBeNull()
  })

  it("never uses a redemption link on another host", () => {
    const md = "# Offer\n\n[Claim offer](https://giftcards.example.com/claim)"
    expect(findClaimLink("Anything", listingCtx(md))).toBeNull()
  })

  it.each(["Download offer", "Claim offer", "Get offer", "Get the deal", "Book now", "Redeem"])(
    "recognises '%s' as a redemption action",
    (text) => {
      const md = `# Offer\n\n[${text}](https://www.examplegrill.co.uk/somewhere)`
      expect(findClaimLink("Anything", listingCtx(md))?.url).toBe("https://www.examplegrill.co.uk/somewhere")
    },
  )

  it("sets the redemption method to link from a verified Download offer destination", () => {
    const result = verifyOffer(
      modelOffer({
        title: field("Classic pizzas for £9.99", "Classic pizzas for £9.99"),
        description: field("Any classic pizza for just £9.99.", "Any classic pizza for just £9.99."),
        promotional_price: field("9.99", "for just £9.99"),
        start_date: field("1 December 2026", "Available from 1 December 2026"),
        expiry_date: field("31 January 2027", "until 31 January 2027"),
        terms: field<string>(null),
        location_restrictions: field<string>(null),
      }),
      listingCtx(),
    )
    expect(result?.extracted.redemption_method).toBe("link")
    expect(result?.extracted.redemption_url).toBe("https://www.examplegrill.co.uk/offers/9-99-classic-pizzas/claim")
    expect(result?.extracted.missing_fields).not.toContain("redemption_method")
  })

  it("accepts a relative redemption link quoted by the model and resolves it on the approved host", () => {
    const result = verifyOffer(
      modelOffer({
        title: field("Christmas starter and main for £20", "Christmas starter and main for £20"),
        redemption_method: field<"link" | "code" | "link_and_code" | "unknown">("link", "Download offer"),
        redemption_url: field("/offers/christmas-starter-and-main-for-20/claim", "/offers/christmas-starter-and-main-for-20/claim"),
      }),
      listingCtx(),
    )
    expect(result?.extracted.redemption_url).toBe("https://www.examplegrill.co.uk/offers/christmas-starter-and-main-for-20/claim")
    expect(result?.extracted.redemption_method).toBe("link")
  })

  it("rejects a model-supplied redemption link on another host", () => {
    const result = verifyOffer(
      modelOffer({
        title: field("Classic pizzas for £9.99", "Classic pizzas for £9.99"),
        redemption_url: field("https://giftcards.example.com/examplegrill", "https://giftcards.example.com/examplegrill"),
      }),
      listingCtx(),
    )
    expect(result?.extracted.redemption_url).toBe("https://www.examplegrill.co.uk/offers/9-99-classic-pizzas/claim")
  })
})
