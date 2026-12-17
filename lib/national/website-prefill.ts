import { checkTarget, defaultResolver, type HostResolver } from "@/lib/national/automation/target-safety"

export type WebsiteDetails = {
  url: string
  name: string | null
  description: string | null
  imageUrl: string | null
  iconUrl: string | null
}

export type PrefillResult =
  | { ok: true; details: WebsiteDetails }
  | { ok: false; code: "unsafe_url" | "private_network" | "dns_failed" | "fetch_failed" | "not_html" | "too_many_redirects" }

export type PrefillDeps = { fetchImpl?: typeof fetch; resolve?: HostResolver; timeoutMs?: number }

const MAX_REDIRECTS = 3
const MAX_HTML_BYTES = 512 * 1024
const MAX_NAME = 120
const MAX_DESCRIPTION = 2000

function hostOf(raw: string) {
  try {
    return new URL(raw).hostname.toLowerCase()
  } catch {
    return ""
  }
}

async function readLimited(response: Response): Promise<string> {
  if (!response.body) return ""
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (total < MAX_HTML_BYTES) {
    const { done, value } = await reader.read()
    if (done || !value) break
    chunks.push(value)
    total += value.byteLength
  }
  await reader.cancel().catch(() => undefined)
  const merged = new Uint8Array(Math.min(total, MAX_HTML_BYTES))
  let offset = 0
  for (const chunk of chunks) {
    const slice = chunk.subarray(0, merged.length - offset)
    merged.set(slice, offset)
    offset += slice.length
    if (offset >= merged.length) break
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged)
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

function decodeEntities(text: string) {
  return text
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITIES[name.toLowerCase()] ?? match)
}

function clean(value: string | null | undefined, max: number) {
  if (!value) return null
  const text = decodeEntities(value).replace(/\s+/g, " ").trim()
  return text ? text.slice(0, max) : null
}

function attr(tag: string, name: string) {
  const match = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)
  return match ? (match[2] ?? match[3] ?? match[4] ?? null) : null
}

function metaContent(tags: string[], keys: string[]) {
  for (const key of keys) {
    for (const tag of tags) {
      const id = (attr(tag, "property") ?? attr(tag, "name") ?? "").toLowerCase()
      if (id === key) {
        const content = attr(tag, "content")
        if (content?.trim()) return content
      }
    }
  }
  return null
}

function absoluteHttps(raw: string | null, base: string) {
  if (!raw) return null
  try {
    const url = new URL(decodeEntities(raw.trim()), base)
    return url.protocol === "https:" ? url.toString() : null
  } catch {
    return null
  }
}

/** Removes a trailing " | Tagline" or " - Home" style suffix from a page title. */
function brandFromTitle(title: string | null) {
  if (!title) return null
  const first = title.split(/\s+[|\-–—:]\s+/)[0]
  return first.trim() || title
}

export function parseWebsiteDetails(html: string, url: string): WebsiteDetails {
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? []
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? []
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? null

  const siteName = metaContent(metaTags, ["og:site_name", "application-name"])
  const name = clean(siteName, MAX_NAME) ?? clean(brandFromTitle(clean(title, 300)), MAX_NAME)
  const description = clean(metaContent(metaTags, ["og:description", "description", "twitter:description"]), MAX_DESCRIPTION)
  const imageUrl = absoluteHttps(metaContent(metaTags, ["og:image:secure_url", "og:image", "twitter:image"]), url)

  const iconRank = (rel: string) => (rel.includes("apple-touch-icon") ? 0 : rel.includes("icon") ? 1 : 9)
  const icons = linkTags
    .map((tag) => ({ rel: (attr(tag, "rel") ?? "").toLowerCase(), href: attr(tag, "href") }))
    .filter((link) => link.href && iconRank(link.rel) < 9)
    .sort((a, b) => iconRank(a.rel) - iconRank(b.rel))
  const iconUrl = absoluteHttps(icons[0]?.href ?? null, url)

  return { url, name, description, imageUrl, iconUrl }
}

/**
 * Fetches a merchant's public home page once, with no AI, and reads its title, description and images.
 * Every hop, including redirects, must resolve to a public address.
 */
export async function fetchWebsiteDetails(rawUrl: unknown, deps: PrefillDeps = {}): Promise<PrefillResult> {
  const fetchImpl = deps.fetchImpl ?? fetch
  const resolve = deps.resolve ?? defaultResolver
  let current = typeof rawUrl === "string" ? rawUrl.trim() : ""

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const target = await checkTarget(current, hostOf(current), resolve)
    if (!target.ok) return { ok: false, code: target.code === "unapproved_host" ? "unsafe_url" : target.code }

    let response: Response
    try {
      response = await fetchImpl(target.url, {
        redirect: "manual",
        headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "EatinOutBot/1.0 (+merchant onboarding)" },
        signal: AbortSignal.timeout(deps.timeoutMs ?? 8000),
      })
    } catch {
      return { ok: false, code: "fetch_failed" }
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location")
      await response.body?.cancel().catch(() => undefined)
      if (!location) return { ok: false, code: "fetch_failed" }
      try {
        current = new URL(location, target.url).toString()
      } catch {
        return { ok: false, code: "fetch_failed" }
      }
      continue
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return { ok: false, code: "fetch_failed" }
    }
    const type = response.headers.get("content-type") ?? ""
    if (!/text\/html|application\/xhtml/i.test(type)) {
      await response.body?.cancel().catch(() => undefined)
      return { ok: false, code: "not_html" }
    }
    return { ok: true, details: parseWebsiteDetails(await readLimited(response), target.url) }
  }
  return { ok: false, code: "too_many_redirects" }
}

export const PREFILL_MESSAGES: Record<Exclude<PrefillResult, { ok: true }>["code"], string> = {
  unsafe_url: "Enter a full https:// website address.",
  private_network: "That address isn't a public website.",
  dns_failed: "That website couldn't be found. Check the address.",
  fetch_failed: "The website didn't respond. You can still fill in the details by hand.",
  not_html: "That address isn't a web page.",
  too_many_redirects: "The website redirected too many times.",
}
