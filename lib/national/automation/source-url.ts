export const MAX_SOURCE_URL_LENGTH = 2048

export type SourceUrlResult = { ok: true; url: string; host: string } | { ok: false; error: string }

const BLOCKED_HOST_SUFFIXES = [".local", ".internal", ".localhost", ".lan", ".home", ".corp", ".test", ".invalid"]
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

/**
 * Accepts only public https pages that a future scanner may fetch: no credentials, custom ports,
 * IP literals or private hostnames. Returns the normalised URL (fragment removed, host lowercased).
 */
export function normaliseSourceUrl(raw: unknown): SourceUrlResult {
  if (typeof raw !== "string") return { ok: false, error: "Source URL is required" }
  const value = raw.trim()
  if (!value) return { ok: false, error: "Source URL is required" }
  if (value.length > MAX_SOURCE_URL_LENGTH) return { ok: false, error: "Source URL is too long" }
  if (/[\s\u0000-\u001f\u007f]/.test(value)) return { ok: false, error: "Source URL must not contain spaces" }

  let url: URL
  try {
    url = new URL(value)
  } catch {
    return { ok: false, error: "Enter a valid URL" }
  }

  if (url.protocol !== "https:") return { ok: false, error: "Source URL must use https" }
  if (url.username || url.password) return { ok: false, error: "Source URL must not contain credentials" }
  if (url.port && url.port !== "443") return { ok: false, error: "Source URL must not use a custom port" }

  const host = url.hostname.toLowerCase().replace(/\.$/, "")
  if (host.startsWith("[") || host.includes(":") || IPV4.test(host)) {
    return { ok: false, error: "Use the brand's domain name, not an IP address" }
  }
  if (!host.includes(".") || host === "localhost" || BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return { ok: false, error: "Source URL must be a public website" }
  }
  if (!/^[a-z0-9.-]+$/.test(host) || host.length > 253) return { ok: false, error: "Source URL host is not valid" }

  url.hash = ""
  url.hostname = host
  return { ok: true, url: url.toString(), host }
}
