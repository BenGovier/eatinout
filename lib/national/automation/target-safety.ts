import { lookup } from "node:dns/promises"
import { normaliseSourceUrl } from "./source-url"

export type HostResolver = (host: string) => Promise<string[]>

export const defaultResolver: HostResolver = async (host) => {
  const records = await lookup(host, { all: true, verbatim: true })
  return records.map((record) => record.address)
}

/** True for loopback, private, link-local, CGNAT, multicast, reserved and other non-public addresses. */
export function isPrivateAddress(address: string): boolean {
  const value = address.toLowerCase()
  if (value.includes(":")) {
    const mapped = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPrivateAddress(mapped[1])
    return (
      value === "::" ||
      value === "::1" ||
      /^f[cd]/.test(value) ||
      /^fe[89ab]/.test(value) ||
      /^ff/.test(value) ||
      value.startsWith("2001:db8") ||
      value.startsWith("64:ff9b")
    )
  }
  const parts = value.split(".").map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true
  const [a, b] = parts
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  )
}

/**
 * Exactly the approved host (case and trailing dot ignored). No www/non-www twin, subdomain or parent domain is
 * trusted automatically: a redirect to any other host is refused, even one on the same brand's domain.
 */
export function hostMatchesApproved(host: string, allowedHost: string): boolean {
  const clean = (value: string) => value.toLowerCase().replace(/\.$/, "")
  return clean(host) === clean(allowedHost)
}

export type TargetCheck = { ok: true; url: string; host: string } | { ok: false; code: "unsafe_url" | "unapproved_host" | "private_network" | "dns_failed" }

/** Validates a URL before dispatch, or a provider-reported final URL after redirects. */
export async function checkTarget(rawUrl: unknown, allowedHost: string, resolve: HostResolver): Promise<TargetCheck> {
  const parsed = normaliseSourceUrl(rawUrl)
  if (!parsed.ok) return { ok: false, code: "unsafe_url" }
  if (!hostMatchesApproved(parsed.host, allowedHost)) return { ok: false, code: "unapproved_host" }
  let addresses: string[]
  try {
    addresses = await resolve(parsed.host)
  } catch {
    return { ok: false, code: "dns_failed" }
  }
  if (addresses.length === 0) return { ok: false, code: "dns_failed" }
  if (addresses.some(isPrivateAddress)) return { ok: false, code: "private_network" }
  return { ok: true, url: parsed.url, host: parsed.host }
}
