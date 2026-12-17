import { describe, expect, it } from "vitest"
import { fetchWebsiteDetails, parseWebsiteDetails } from "@/lib/national/website-prefill"

const PUBLIC = async () => ["93.184.216.34"]

function html(body: string, init: ResponseInit = {}) {
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, ...init })
}

describe("parseWebsiteDetails", () => {
  it("prefers og:site_name and og:description, and resolves relative images", () => {
    const details = parseWebsiteDetails(
      `<html><head><title>Home | Frankie &amp; Benny's</title>
       <meta property="og:site_name" content="Frankie &amp; Benny&#39;s">
       <meta name="description" content="Italian-American dining">
       <meta property="og:image" content="/img/hero.jpg">
       <link rel="apple-touch-icon" href="/icon.png"></head></html>`,
      "https://www.frankieandbennys.com/",
    )
    expect(details.name).toBe("Frankie & Benny's")
    expect(details.description).toBe("Italian-American dining")
    expect(details.imageUrl).toBe("https://www.frankieandbennys.com/img/hero.jpg")
    expect(details.iconUrl).toBe("https://www.frankieandbennys.com/icon.png")
  })

  it("falls back to the title before its separator and ignores insecure images", () => {
    const details = parseWebsiteDetails(
      `<title>Pizza Place - Order online</title><meta property="og:image" content="http://cdn.example/x.jpg">`,
      "https://pizza.example/",
    )
    expect(details.name).toBe("Pizza Place")
    expect(details.imageUrl).toBeNull()
  })
})

describe("fetchWebsiteDetails", () => {
  it("rejects non-https and private addresses before fetching", async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      return html("")
    }) as typeof fetch
    expect(await fetchWebsiteDetails("http://example.com", { fetchImpl, resolve: PUBLIC })).toMatchObject({ ok: false })
    expect(await fetchWebsiteDetails("https://intranet.example", { fetchImpl, resolve: async () => ["10.0.0.5"] })).toEqual({
      ok: false,
      code: "private_network",
    })
    expect(calls).toBe(0)
  })

  it("checks every redirect hop", async () => {
    const fetchImpl = (async (url: string) =>
      url.startsWith("https://brand.example")
        ? new Response(null, { status: 301, headers: { location: "https://internal.example/" } })
        : html("<title>Internal</title>")) as unknown as typeof fetch
    const resolve = async (host: string) => (host === "internal.example" ? ["127.0.0.1"] : ["93.184.216.34"])
    expect(await fetchWebsiteDetails("https://brand.example/", { fetchImpl, resolve })).toEqual({ ok: false, code: "private_network" })
  })

  it("returns details for a public page and refuses non-HTML", async () => {
    const page = (async () => html("<title>Burger Co</title>")) as unknown as typeof fetch
    expect(await fetchWebsiteDetails("https://burger.example/", { fetchImpl: page, resolve: PUBLIC })).toMatchObject({
      ok: true,
      details: { name: "Burger Co", url: "https://burger.example/" },
    })
    const json = (async () => new Response("{}", { headers: { "content-type": "application/json" } })) as unknown as typeof fetch
    expect(await fetchWebsiteDetails("https://burger.example/", { fetchImpl: json, resolve: PUBLIC })).toEqual({ ok: false, code: "not_html" })
  })
})
