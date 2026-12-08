/** Dependency-free so the client source manager can share these rules with the server. */

export const MAX_IMAGE_HOSTS = 5

export type ImageHostPolicy = { allowedHost: string; imageHosts: readonly string[] }

const HOSTNAME = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/

function cleanHost(value: string) {
  return value.trim().toLowerCase().replace(/\.$/, "")
}

/**
 * Validates an administrator-entered list of image hosts: exact hostnames only. No wildcards, schemes, ports, paths
 * or IP literals, so a verified CDN host can never widen to a whole domain or a private address.
 */
export function normaliseImageHosts(input: unknown): { ok: true; hosts: string[] } | { ok: false } {
  if (input === null || input === undefined) return { ok: true, hosts: [] }
  if (!Array.isArray(input) || input.length > MAX_IMAGE_HOSTS) return { ok: false }
  const hosts = new Set<string>()
  for (const raw of input) {
    if (typeof raw !== "string") return { ok: false }
    const host = cleanHost(raw)
    if (!HOSTNAME.test(host) || /^\d+(\.\d+){3}$/.test(host) || host === "localhost") return { ok: false }
    hosts.add(host)
  }
  return { ok: true, hosts: [...hosts] }
}

/** Exactly the source's approved host, or one of its explicitly verified image hosts. Never a parent or subdomain. */
export function imageHostAllowed(host: string, policy: ImageHostPolicy): boolean {
  const clean = cleanHost(host)
  return clean === cleanHost(policy.allowedHost) || policy.imageHosts.some((candidate) => cleanHost(candidate) === clean)
}
