import { getSafeReturnUrl } from "@/lib/safe-return-url"

export type JoinPlan = "free" | "premium"

/** `/join` with a preselected plan and, when it is an internal path, a return destination. */
export function buildJoinHref(plan: JoinPlan, returnUrl?: string | null): string {
  const params = new URLSearchParams({ plan })
  const safeReturnUrl = getSafeReturnUrl(returnUrl, "")
  if (safeReturnUrl) params.set("returnUrl", safeReturnUrl)
  return `/join?${params.toString()}`
}

/** Sends a signed-out visitor to `/join` and brings them back to the page they were on. */
export function redirectSignedOutToJoin(plan: JoinPlan): void {
  window.location.assign(buildJoinHref(plan, window.location.pathname + window.location.search))
}

export function buildSignInHref(returnUrl?: string | null): string {
  const safeReturnUrl = getSafeReturnUrl(returnUrl, "")
  return safeReturnUrl ? `/sign-in?redirect=${encodeURIComponent(safeReturnUrl)}` : "/sign-in"
}

/** Current path plus an `offerId` deep link, so the same offer reopens after sign-up or sign-in. */
export function offerReturnUrl(pathname: string | null, offerId?: string | null): string {
  const path = pathname || "/restaurants"
  return offerId ? `${path}?offerId=${encodeURIComponent(offerId)}` : path
}
