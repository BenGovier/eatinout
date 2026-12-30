export const DISH25_CODE = "DISH25"

// Existing destinations only. DISH25 is typed at checkout; there is no supported code prefill.
export const DISH25_ROUTES = {
  premium: "/join?plan=premium",
  free: "/join?plan=free",
  chains: "/restaurants?tab=chains",
  local: "/restaurants?tab=members",
  membershipTerms: "/terms",
} as const

export function merchantHref(slug: string) {
  return `/big-brands/merchant/${encodeURIComponent(slug)}`
}

export function restaurantHref(restaurant: { slug?: string | null; id: string }) {
  return `/restaurant/${encodeURIComponent(restaurant.slug || restaurant.id)}`
}
