import type { DiscoveryTab } from "@/components/restaurants/discovery-tabs"

export const DISCOVERY_TAB_PARAM = "tab"
export const DISCOVERY_TAB_STORAGE_KEY = "restaurantsDiscoveryTab"
export const DEFAULT_DISCOVERY_TAB: DiscoveryTab = "chains"

const TAB_TO_PARAM: Record<DiscoveryTab, string> = {
  chains: "chains",
  independent: "members",
}

const PARAM_TO_TAB: Record<string, DiscoveryTab> = {
  chains: "chains",
  members: "independent",
  independent: "independent",
}

// Older links (hero, merchant detail, sign-up return URL) pointed at the removed #big-brands anchor.
const LEGACY_HASH_TO_TAB: Record<string, DiscoveryTab> = {
  "#big-brands": "chains",
}

export function discoveryTabFromParam(value: string | null | undefined): DiscoveryTab | null {
  if (!value) return null
  return PARAM_TO_TAB[value.trim().toLowerCase()] ?? null
}

export function discoveryTabFromSaved(value: string | null | undefined): DiscoveryTab | null {
  return value === "chains" || value === "independent" ? value : null
}

/** URL parameter wins, then a legacy hash, then the tab remembered this session, then the default. */
export function resolveDiscoveryTab({
  search,
  hash,
  saved,
}: {
  search: string
  hash: string
  saved: string | null
}): DiscoveryTab {
  return (
    discoveryTabFromParam(new URLSearchParams(search).get(DISCOVERY_TAB_PARAM)) ??
    LEGACY_HASH_TO_TAB[hash] ??
    discoveryTabFromSaved(saved) ??
    DEFAULT_DISCOVERY_TAB
  )
}

export function discoveryTabHref(tab: DiscoveryTab) {
  return `/restaurants?${DISCOVERY_TAB_PARAM}=${TAB_TO_PARAM[tab]}`
}

/** Same path and other parameters, with the tab parameter set and any legacy anchor removed. */
export function withDiscoveryTab({ pathname, search, hash }: { pathname: string; search: string; hash: string }, tab: DiscoveryTab) {
  const params = new URLSearchParams(search)
  params.set(DISCOVERY_TAB_PARAM, TAB_TO_PARAM[tab])
  const keptHash = LEGACY_HASH_TO_TAB[hash] ? "" : hash
  return `${pathname}?${params.toString()}${keptHash}`
}
