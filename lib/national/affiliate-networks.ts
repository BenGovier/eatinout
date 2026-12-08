export const AFFILIATE_NETWORKS = ["CJ", "Impact", "Awin", "Direct", "Other"] as const
export type AffiliateNetwork = (typeof AFFILIATE_NETWORKS)[number]

export function isAffiliateNetwork(value: unknown): value is AffiliateNetwork {
  return typeof value === "string" && (AFFILIATE_NETWORKS as readonly string[]).includes(value)
}
