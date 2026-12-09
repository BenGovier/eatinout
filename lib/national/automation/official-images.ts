import { createHash } from "node:crypto"
import { parse, type HTMLElement } from "node-html-parser"
import sharp from "sharp"

/**
 * Official promotional image discovery.
 *
 * Discovery only finds and describes images on the brand's own page. It never downloads or republishes anything;
 * that stays behind the per-source reuse permission (see official-image-sync.ts).
 */

/**
 * `content`: a page image with no promotion card or hero around it. Only returned for offer analysis
 * (`includeContentImages`), never for matching or republication.
 */
export type DiscoveryMethod = "card" | "hero" | "og_image" | "content"

export type DiscoveredImage = {
  url: string
  method: DiscoveryMethod
  alt: string | null
  /** The heading of the promotion card the image sits in, when the card has exactly one heading. */
  heading: string | null
  /** Absolute https links inside the same card. */
  links: string[]
  /** Document order, used to break ties. og:image is -1. */
  order: number
}

import { imageHostAllowed, type ImageHostPolicy } from "./image-hosts"

export { imageHostAllowed, normaliseImageHosts, type ImageHostPolicy } from "./image-hosts"

const GENERIC_PATH =
  /(^|[\/_.-])(icons?|sprites?|logos?|favicons?|pixel|spacer|badges?|avatars?|placeholder|loader|loading|spinner|payment|visa|mastercard|amex|paypal|apple-?pay|google-?pay|app-?store|google-?play|play-?store|social|facebook|instagram|twitter|tiktok|youtube|linkedin|pinterest|arrow|chevron|close|menu|hamburger|search|cart|basket|flag|qr)([\/_.-]|$)/i
const GENERIC_EXTENSION = /\.(svg|gif|ico|bmp)(\?|#|$)/i
const HERO_HINT = /(hero|banner|masthead|carousel|slider|slide|jumbotron|promo-?header|feature)/i
const NAVIGATION_TAGS = new Set(["nav", "footer"])
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4"])
const MIN_DECLARED_SIZE = 120
const MAX_IMAGES = 60

function resolveHttps(raw: string | undefined | null, pageUrl: string): string | null {
  const value = raw?.trim()
  if (!value || value.startsWith("data:") || value.length > 2000) return null
  try {
    const url = new URL(value, pageUrl)
    if (url.protocol !== "https:") return null
    url.hash = ""
    return url.toString()
  } catch {
    return null
  }
}

/** The largest candidate of a srcset (by width descriptor, then density), or null. */
export function largestSrcsetUrl(srcset: string | undefined | null): string | null {
  if (!srcset) return null
  let best: { url: string; size: number } | null = null
  for (const part of srcset.split(/,\s+(?=\S)/)) {
    const [url, descriptor = "1x"] = part.trim().split(/\s+/)
    if (!url) continue
    const match = descriptor.match(/^(\d+(?:\.\d+)?)([wx])$/)
    const size = match ? Number(match[1]) * (match[2] === "x" ? 1000 : 1) : 1000
    if (!best || size > best.size) best = { url, size }
  }
  return best?.url ?? null
}

function backgroundImageUrl(style: string | undefined): string | null {
  const match = style?.match(/background(?:-image)?\s*:[^;]*url\(\s*(['"]?)([^'")]+)\1\s*\)/i)
  return match?.[2] ?? null
}

function isGenericAsset(url: string): boolean {
  try {
    const path = decodeURIComponent(new URL(url).pathname)
    return GENERIC_EXTENSION.test(path) || GENERIC_PATH.test(path)
  } catch {
    return true
  }
}

function declaredTooSmall(element: HTMLElement): boolean {
  for (const name of ["width", "height"]) {
    const value = Number.parseInt(element.getAttribute(name) ?? "", 10)
    if (Number.isFinite(value) && value > 0 && value < MIN_DECLARED_SIZE) return true
  }
  return false
}

function ancestors(element: HTMLElement): HTMLElement[] {
  const list: HTMLElement[] = []
  let current = element.parentNode as HTMLElement | null
  while (current && current.tagName) {
    list.push(current)
    current = current.parentNode as HTMLElement | null
  }
  return list
}

function textOf(element: HTMLElement): string {
  return element.text.replace(/\s+/g, " ").trim()
}

function isNavigation(chain: HTMLElement[]): boolean {
  return chain.some((node) => {
    const tag = node.tagName?.toLowerCase()
    return NAVIGATION_TAGS.has(tag) || node.getAttribute("role") === "navigation" || node.getAttribute("aria-hidden") === "true"
  })
}

function headingsIn(element: HTMLElement): string[] {
  const texts = element
    .querySelectorAll("h1, h2, h3, h4")
    .map(textOf)
    .filter((text) => text.length > 0 && text.length <= 200)
  return [...new Set(texts)]
}

function linksIn(element: HTMLElement, pageUrl: string): string[] {
  const links = new Set<string>()
  const own = element.tagName?.toLowerCase() === "a" ? [element] : []
  for (const anchor of [...own, ...element.querySelectorAll("a[href]")]) {
    const url = resolveHttps(anchor.getAttribute("href"), pageUrl)
    if (url) links.add(url)
    if (links.size >= 10) break
  }
  return [...links]
}

/**
 * The promotion card an image belongs to: the nearest ancestor that contains a heading. The image is only
 * attributed to that heading when the card holds exactly one distinct heading; a wrapper holding several
 * promotions is not evidence for any one of them.
 */
function cardContext(chain: HTMLElement[], pageUrl: string): { heading: string | null; links: string[]; hero: boolean } {
  const hero = chain.slice(0, 6).some((node) => HERO_HINT.test(`${node.getAttribute("class") ?? ""} ${node.getAttribute("id") ?? ""}`))
  for (const node of chain.slice(0, 8)) {
    if (node.tagName?.toLowerCase() === "body") break
    const headings = HEADING_TAGS.has(node.tagName?.toLowerCase()) ? [textOf(node)] : headingsIn(node)
    if (headings.length === 0) continue
    if (headings.length > 1) return { heading: null, links: [], hero }
    // A link wrapping the whole card (a common pattern) sits above the card; include the nearest one.
    const wrappingLink = chain.find((ancestor) => ancestor.tagName?.toLowerCase() === "a")
    const links = linksIn(node, pageUrl)
    const wrapped = wrappingLink ? resolveHttps(wrappingLink.getAttribute("href"), pageUrl) : null
    return { heading: headings[0], links: wrapped && !links.includes(wrapped) ? [wrapped, ...links] : links, hero }
  }
  return { heading: null, links: [], hero }
}

function imageUrlOf(element: HTMLElement, pageUrl: string): string | null {
  const tag = element.tagName?.toLowerCase()
  if (tag === "source") return resolveHttps(largestSrcsetUrl(element.getAttribute("srcset") ?? element.getAttribute("data-srcset")), pageUrl)
  if (tag === "img") {
    const candidate =
      largestSrcsetUrl(element.getAttribute("srcset") ?? element.getAttribute("data-srcset")) ??
      element.getAttribute("data-src") ??
      element.getAttribute("data-lazy-src") ??
      element.getAttribute("data-original") ??
      element.getAttribute("src")
    return resolveHttps(candidate, pageUrl)
  }
  return resolveHttps(element.getAttribute("data-bg") ?? element.getAttribute("data-background") ?? backgroundImageUrl(element.getAttribute("style")), pageUrl)
}

const METHOD_RANK: Record<DiscoveryMethod, number> = { card: 3, hero: 2, og_image: 1, content: 0 }

/**
 * Every plausible promotional image on the page, with the page structure around it. Navigation, footers, hidden
 * elements, icons, logos, payment and social graphics, tiny images and hosts outside the policy are dropped.
 */
export function discoverPageImages(input: {
  html: string | null
  rawHtml?: string | null
  ogImage: string | null
  pageUrl: string
  policy: ImageHostPolicy
}): DiscoveredImage[] {
  return discoverPageImagesWithDiagnostics(input).images
}

/** Unrecognised image hosts reported per scan. */
export const MAX_REPORTED_HOSTS = 10

export type ImageDiscoveryDiagnostics = {
  images: DiscoveredImage[]
  /** Distinct image URLs seen on the page (og:image included), before any filtering. */
  found: number
  /** Distinct image URLs dropped: navigation, icons and logos, tiny images, no promotion context, or an unapproved host. */
  filtered: number
  /** Hosts serving otherwise usable images that are neither the source's host nor an approved image host. */
  unrecognisedHosts: string[]
}

/**
 * discoverPageImages with the counts behind it. Reads both the processed HTML and, when present, the raw page HTML
 * (Firecrawl's main-content HTML can drop banner and hero artwork). Images on unapproved hosts are reported by host
 * only; they are never returned, so nothing from them can be observed, downloaded or published.
 */
export function discoverPageImagesWithDiagnostics(input: {
  html: string | null
  rawHtml?: string | null
  ogImage: string | null
  pageUrl: string
  policy: ImageHostPolicy
  /** Also keep images with no promotion context (method `content`). Offer analysis only. */
  includeContentImages?: boolean
  /**
   * Accept images on any https host. Offer analysis only: those images are read, never stored or republished, so
   * the host policy (which governs republication) does not apply. Downloads still check for public addresses.
   */
  anyHost?: boolean
}): ImageDiscoveryDiagnostics {
  const found = new Map<string, DiscoveredImage>()
  const seen = new Set<string>()
  const unrecognised = new Set<string>()
  const keep = (image: DiscoveredImage) => {
    let host: string
    try {
      host = new URL(image.url).hostname.toLowerCase()
    } catch {
      return
    }
    if (isGenericAsset(image.url)) return
    if (!input.anyHost && !imageHostAllowed(host, input.policy)) {
      if (unrecognised.size < MAX_REPORTED_HOSTS) unrecognised.add(host)
      return
    }
    const existing = found.get(image.url)
    if (!existing || METHOD_RANK[image.method] > METHOD_RANK[existing.method]) found.set(image.url, existing ? { ...image, order: Math.min(existing.order, image.order) } : image)
  }

  const og = resolveHttps(input.ogImage, input.pageUrl)
  if (og) {
    seen.add(og)
    keep({ url: og, method: "og_image", alt: null, heading: null, links: [], order: -1 })
  }

  // Processed HTML first, then the raw page; document order restarts per document but ties only break by order.
  const documents = [input.html, input.rawHtml].filter((doc): doc is string => typeof doc === "string" && doc.length > 0)
  let offset = 0
  for (const html of documents) {
    let root: HTMLElement
    try {
      root = parse(html.slice(0, 2_000_000), { blockTextElements: { script: false, style: false, noscript: false } })
    } catch {
      root = parse("")
    }
    const elements = root.querySelectorAll("img, picture source, [style*=background], [data-bg], [data-background]").slice(0, 400)
    elements.forEach((element, index) => {
      const order = offset + index
      const url = imageUrlOf(element, input.pageUrl)
      if (!url) return
      seen.add(url)
      if (found.size >= MAX_IMAGES) return
      if (element.tagName?.toLowerCase() === "img" && declaredTooSmall(element)) return
      const chain = ancestors(element)
      if (isNavigation(chain)) return
      const imageElement = element.tagName?.toLowerCase() === "source" ? chain.find((node) => node.tagName?.toLowerCase() === "picture")?.querySelector("img") : element
      const alt = imageElement?.getAttribute("alt")?.replace(/\s+/g, " ").trim().slice(0, 300) || null
      const context = cardContext(chain, input.pageUrl)
      if (context.heading) keep({ url, method: "card", alt, heading: context.heading, links: context.links, order })
      else if (context.hero) keep({ url, method: "hero", alt, heading: null, links: [], order })
      else if (input.includeContentImages) keep({ url, method: "content", alt, heading: null, links: [], order })
    })
    offset += elements.length
  }
  const images = [...found.values()].sort((a, b) => a.order - b.order)
  return { images, found: seen.size, filtered: Math.max(0, seen.size - images.length), unrecognisedHosts: [...unrecognised].sort() }
}

// ---- Matching ---------------------------------------------------------------------------------------

export type OfferForMatching = {
  offerKey: string
  title: string
  /** Official URLs that belong to this promotion only: its own redemption link and its own terms page. */
  urls: string[]
}

export type MatchBasis = "card_heading_and_link" | "card_heading" | "card_link" | "single_promotion_hero" | "single_promotion_og_image"

export type ImageMatch = { offerKey: string; image: DiscoveredImage; basis: MatchBasis }

const STOP_WORDS = new Set(["the", "and", "for", "with", "your", "our", "all", "any", "get", "now", "new", "a", "an", "of", "on", "at", "to", "in", "only"])

function normaliseTitle(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, "")
    .replace(/[^a-z0-9£%]+/g, " ")
    .trim()
}

function titleTokens(value: string): string[] {
  return normaliseTitle(value)
    .split(" ")
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token))
}

/** 1 for the same title, 0.9 when one contains the other, otherwise token overlap (Dice). */
export function headingSimilarity(heading: string, title: string): number {
  const a = normaliseTitle(heading)
  const b = normaliseTitle(title)
  if (!a || !b) return 0
  if (a === b) return 1
  const shorter = a.length <= b.length ? a : b
  const longer = a.length <= b.length ? b : a
  if (shorter.length >= 8 && longer.includes(shorter)) return 0.9
  const ta = new Set(titleTokens(heading))
  const tb = new Set(titleTokens(title))
  if (ta.size === 0 || tb.size === 0) return 0
  let shared = 0
  for (const token of ta) if (tb.has(token)) shared += 1
  return (2 * shared) / (ta.size + tb.size)
}

function samePage(a: string, b: string): boolean {
  try {
    const x = new URL(a)
    const y = new URL(b)
    return x.hostname.toLowerCase() === y.hostname.toLowerCase() && x.pathname.replace(/\/+$/, "") === y.pathname.replace(/\/+$/, "")
  } catch {
    return false
  }
}

const HEADING_MATCH = 0.75
const HEADING_MARGIN = 0.2
const BASIS_RANK: Record<MatchBasis, number> = {
  card_heading_and_link: 5,
  card_heading: 4,
  card_link: 3,
  single_promotion_hero: 2,
  single_promotion_og_image: 1,
}

/**
 * High-confidence matches only. An image is attributed to a promotion when its own card's heading clearly names
 * that promotion and no other, or the card links to that promotion's own redemption or terms page and no other's.
 * On a page that carries exactly one promotion, the hero banner or the page's share image also counts. Anything
 * ambiguous (an image claimed by two promotions, a heading close to two titles) is left unmatched.
 */
export function matchImagesToOffers(images: DiscoveredImage[], offers: OfferForMatching[], ctx: { pageUrl: string }): Map<string, ImageMatch> {
  const claims = new Map<string, ImageMatch[]>()
  const claim = (match: ImageMatch) => claims.set(match.image.url, [...(claims.get(match.image.url) ?? []), match])

  for (const image of images) {
    if (image.method !== "card") continue
    const scored = offers
      .map((offer) => ({ offer, score: image.heading ? headingSimilarity(image.heading, offer.title) : 0 }))
      .sort((a, b) => b.score - a.score)
    const [best, second] = scored
    const headingWinner = best && best.score >= HEADING_MATCH && best.score - (second?.score ?? 0) >= HEADING_MARGIN ? best.offer : null
    const linked = offers.filter((offer) =>
      offer.urls.some((url) => !samePage(url, ctx.pageUrl) && image.links.some((link) => samePage(link, url))),
    )
    const linkWinner = linked.length === 1 ? linked[0] : null
    if (headingWinner && linkWinner && headingWinner.offerKey !== linkWinner.offerKey) continue
    const offer = headingWinner ?? linkWinner
    if (!offer) continue
    // A heading that clearly names a different promotion overrules a shared link.
    if (!headingWinner && best && best.score >= HEADING_MATCH && best.offer.offerKey !== offer.offerKey) continue
    claim({
      offerKey: offer.offerKey,
      image,
      basis: headingWinner && linkWinner ? "card_heading_and_link" : headingWinner ? "card_heading" : "card_link",
    })
  }

  let path = "/"
  try {
    path = new URL(ctx.pageUrl).pathname
  } catch {}
  if (offers.length === 1 && path.replace(/\/+$/, "") !== "") {
    const only = offers[0]
    const hero = images.find((image) => image.method === "hero")
    if (hero) claim({ offerKey: only.offerKey, image: hero, basis: "single_promotion_hero" })
    const og = images.find((image) => image.method === "og_image")
    if (og) claim({ offerKey: only.offerKey, image: og, basis: "single_promotion_og_image" })
  }

  const result = new Map<string, ImageMatch>()
  for (const matches of claims.values()) {
    const keys = new Set(matches.map((match) => match.offerKey))
    if (keys.size !== 1) continue
    const strongest = matches.sort((a, b) => BASIS_RANK[b.basis] - BASIS_RANK[a.basis])[0]
    const current = result.get(strongest.offerKey)
    if (
      !current ||
      BASIS_RANK[strongest.basis] > BASIS_RANK[current.basis] ||
      (BASIS_RANK[strongest.basis] === BASIS_RANK[current.basis] && strongest.image.order < current.image.order)
    ) {
      result.set(strongest.offerKey, strongest)
    }
  }
  return result
}

// ---- Downloaded image checks and variants -----------------------------------------------------------

export const LARGE_MAX_EDGE = 1280
export const SMALL_MAX_EDGE = 640
export const LARGE_TARGET_BYTES = 160 * 1024
export const SMALL_TARGET_BYTES = 48 * 1024
const MIN_WIDTH = 480
const MIN_HEIGHT = 240

export type ImageCheck = { ok: true; width: number; height: number } | { ok: false; code: "unreadable" | "too_small" | "wrong_shape" | "blank" }

/** Rejects images that cannot be promotional artwork: unreadable, tiny, extreme shapes, or a single flat colour. */
export async function inspectOfficialImage(buffer: Buffer): Promise<ImageCheck> {
  try {
    const image = sharp(buffer, { failOn: "error" }).rotate()
    const meta = await image.metadata()
    const rotated = (meta.orientation ?? 1) >= 5
    const width = (rotated ? meta.height : meta.width) ?? 0
    const height = (rotated ? meta.width : meta.height) ?? 0
    if (width < MIN_WIDTH || height < MIN_HEIGHT) return { ok: false, code: "too_small" }
    const ratio = width / height
    if (ratio < 0.5 || ratio > 4) return { ok: false, code: "wrong_shape" }
    const stats = await sharp(buffer, { failOn: "error" }).stats()
    const colour = stats.channels.slice(0, 3)
    const spread = colour.reduce((sum, channel) => sum + channel.stdev, 0) / Math.max(colour.length, 1)
    if (spread < 4) return { ok: false, code: "blank" }
    return { ok: true, width, height }
  } catch {
    return { ok: false, code: "unreadable" }
  }
}

export type PreparedVariant = { buffer: Buffer; width: number; height: number; bytes: number; sha256: string }

async function encodeWithin(input: Buffer, maxEdge: number, targetBytes: number): Promise<PreparedVariant> {
  let smallest: Buffer | null = null
  for (const quality of [82, 74, 66, 58, 50]) {
    const buffer = await sharp(input, { failOn: "error" })
      .rotate()
      .resize(maxEdge, maxEdge, { fit: "inside", withoutEnlargement: true })
      .webp({ quality, effort: 4 })
      .toBuffer()
    if (!smallest || buffer.length < smallest.length) smallest = buffer
    if (buffer.length <= targetBytes) break
  }
  const buffer = smallest!
  const meta = await sharp(buffer).metadata()
  return {
    buffer,
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    bytes: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
  }
}

/**
 * Lightweight WebP copies of official artwork. Resized to fit, never cropped, so text and prices printed on the
 * artwork stay intact. The small variant is for mobile cards and carousels; the large one for the offer page.
 */
export async function prepareOfficialVariants(input: Buffer): Promise<{ large: PreparedVariant; small: PreparedVariant }> {
  const large = await encodeWithin(input, LARGE_MAX_EDGE, LARGE_TARGET_BYTES)
  const small = await encodeWithin(input, SMALL_MAX_EDGE, SMALL_TARGET_BYTES)
  return { large, small }
}

export function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex")
}
