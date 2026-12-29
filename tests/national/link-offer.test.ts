import { describe, expect, it, vi } from "vitest"
import { claimAndOpen, isWebUrl, OFFER_ENDED, type PendingTab } from "@/lib/national/link-offer"
import { listLinkOnlyOfferIds } from "@/lib/national/link-only-offers"

const OFFER = "11111111-2222-4333-8444-555555555555"
const OTHER = "66666666-7777-4888-9999-aaaaaaaaaaaa"
const DEST = "https://brand.example/deal?utm_source=eatinout&ref=abc"

function fakeTab(): PendingTab & { replace: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> } {
  const replace = vi.fn()
  const tab = {
    closed: false,
    opener: {} as unknown,
    close: vi.fn(() => {
      tab.closed = true
    }),
    location: { replace },
    replace,
  }
  return tab
}

function respond(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
}

describe("claimAndOpen", () => {
  it("opens the tab before the claim request and navigates it to the exact destination", async () => {
    const order: string[] = []
    const tab = fakeTab()
    const fetchImpl = vi.fn(async () => {
      order.push("fetch")
      return new Response(JSON.stringify({ redemption_method: "link", destination_url: DEST }), { status: 200 })
    }) as unknown as typeof fetch
    const result = await claimAndOpen({
      offerId: OFFER,
      merchantName: "Brand",
      openTab: () => {
        order.push("open")
        return tab
      },
      fetchImpl,
    })
    expect(order).toEqual(["open", "fetch"])
    expect(tab.opener).toBeNull()
    expect(tab.replace).toHaveBeenCalledWith(DEST)
    expect(result).toEqual({ kind: "opened", url: DEST })
  })

  it("uses the protected claim endpoint with same-origin credentials", async () => {
    const fetchImpl = respond(200, { redemption_method: "link", destination_url: DEST })
    await claimAndOpen({ offerId: OFFER, merchantName: "Brand", openTab: fakeTab, fetchImpl })
    expect(fetchImpl).toHaveBeenCalledWith(`/api/big-brands/${OFFER}/claim`, { method: "POST", credentials: "same-origin" })
  })

  it("returns a manual link when the browser blocks the tab", async () => {
    const result = await claimAndOpen({
      offerId: OFFER,
      merchantName: "Brand",
      openTab: () => null,
      fetchImpl: respond(200, { redemption_method: "link", destination_url: DEST }),
    })
    expect(result).toEqual({ kind: "blocked", url: DEST })
  })

  it("closes the pending tab and asks for sign-in on 401", async () => {
    const tab = fakeTab()
    const result = await claimAndOpen({ offerId: OFFER, merchantName: "Brand", openTab: () => tab, fetchImpl: respond(401, {}) })
    expect(result).toEqual({ kind: "signin" })
    expect(tab.close).toHaveBeenCalled()
    expect(tab.replace).not.toHaveBeenCalled()
  })

  it("closes the tab and reports an ended offer on 404", async () => {
    const tab = fakeTab()
    const result = await claimAndOpen({ offerId: OFFER, merchantName: "Brand", openTab: () => tab, fetchImpl: respond(404, {}) })
    expect(result).toEqual({ kind: "error", message: OFFER_ENDED })
    expect(tab.close).toHaveBeenCalled()
  })

  it("never shows success on a network failure", async () => {
    const tab = fakeTab()
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline")
    }) as unknown as typeof fetch
    const result = await claimAndOpen({ offerId: OFFER, merchantName: "Brand", openTab: () => tab, fetchImpl })
    expect(result.kind).toBe("error")
    expect(tab.close).toHaveBeenCalled()
  })

  it("refuses non-web destinations", async () => {
    const tab = fakeTab()
    const result = await claimAndOpen({
      offerId: OFFER,
      merchantName: "Brand",
      openTab: () => tab,
      fetchImpl: respond(200, { redemption_method: "link", destination_url: "javascript:alert(1)" }),
    })
    expect(result.kind).toBe("fallback")
    expect(tab.replace).not.toHaveBeenCalled()
    expect(tab.close).toHaveBeenCalled()
  })

  it("hands a changed method (code) to the existing reveal", async () => {
    const tab = fakeTab()
    const result = await claimAndOpen({
      offerId: OFFER,
      merchantName: "Brand",
      openTab: () => tab,
      fetchImpl: respond(200, { redemption_method: "code", voucher_code: "SAVE10" }),
    })
    expect(result).toEqual({ kind: "fallback", data: { redemption_method: "code", voucher_code: "SAVE10" } })
    expect(tab.close).toHaveBeenCalled()
  })
})

describe("isWebUrl", () => {
  it("accepts only http and https", () => {
    expect(isWebUrl(DEST)).toBe(true)
    expect(isWebUrl("http://brand.example")).toBe(true)
    expect(isWebUrl("javascript:alert(1)")).toBe(false)
    expect(isWebUrl("not a url")).toBe(false)
    expect(isWebUrl(undefined)).toBe(false)
  })
})

describe("listLinkOnlyOfferIds", () => {
  function client(rows: { id: string; redemption_method: string | null }[], error: { message: string } | null = null) {
    const select = vi.fn(() => ({ in: vi.fn(async () => ({ data: rows, error })) }))
    return { from: vi.fn(() => ({ select })), select }
  }

  it("reads only the id and method columns and returns link-only offers", async () => {
    const c = client([
      { id: OFFER, redemption_method: "link" },
      { id: OTHER, redemption_method: "link_and_code" },
    ])
    const ids = await listLinkOnlyOfferIds([OFFER, OTHER], async () => c)
    expect(ids).toEqual([OFFER])
    expect(c.select).toHaveBeenCalledWith("id, redemption_method")
  })

  it("skips invalid ids and queries nothing when none remain", async () => {
    const c = client([])
    expect(await listLinkOnlyOfferIds(["bad"], async () => c)).toEqual([])
    expect(c.from).not.toHaveBeenCalled()
  })

  it("falls back to an empty list on errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await listLinkOnlyOfferIds([OFFER], async () => client([], { message: "boom" }))).toEqual([])
    expect(
      await listLinkOnlyOfferIds([OFFER], async () => {
        throw new Error("no creds")
      }),
    ).toEqual([])
  })
})
