export type ClaimBody = { redemption_method?: string; destination_url?: string; voucher_code?: string; error?: string }

export type LinkClaimResult =
  | { kind: "opened"; url: string }
  | { kind: "blocked"; url: string }
  | { kind: "signin" }
  | { kind: "fallback"; data: ClaimBody & { redemption_method: string } }
  | { kind: "error"; message: string }

export type PendingTab = {
  closed: boolean
  opener: unknown
  close: () => void
  location: { replace: (url: string) => void }
  document?: { title: string; body: { textContent: string | null } | null }
}

export const CLAIM_FAILED = "We couldn't get this offer. Please try again."
export const OFFER_ENDED = "Sorry, this offer is no longer available."

export function isWebUrl(value: unknown): value is string {
  if (typeof value !== "string") return false
  try {
    const { protocol } = new URL(value)
    return protocol === "https:" || protocol === "http:"
  } catch {
    return false
  }
}

function closeQuietly(tab: PendingTab | null) {
  try {
    if (tab && !tab.closed) tab.close()
  } catch {
    // A cross-origin or already-closed tab can throw; there is nothing left to clean up.
  }
}

/**
 * Opens the tab before any await, because browsers (notably iOS Safari) only allow a new tab from the
 * synchronous part of a tap. The protected claim then supplies the destination. The tab is closed on any
 * failure so no blank tab is left behind, and a blocked tab returns the URL for a manual link.
 */
export async function claimAndOpen({
  offerId,
  merchantName,
  openTab,
  fetchImpl = fetch,
}: {
  offerId: string
  merchantName: string
  openTab: () => PendingTab | null
  fetchImpl?: typeof fetch
}): Promise<LinkClaimResult> {
  let tab: PendingTab | null = null
  try {
    tab = openTab()
  } catch {
    tab = null
  }
  if (tab) {
    try {
      tab.opener = null
      if (tab.document) {
        tab.document.title = `Opening ${merchantName}`
        if (tab.document.body) tab.document.body.textContent = `Opening ${merchantName}'s website...`
      }
    } catch {
      // Cosmetic only.
    }
  }

  try {
    const res = await fetchImpl(`/api/big-brands/${encodeURIComponent(offerId)}/claim`, {
      method: "POST",
      credentials: "same-origin",
    })
    if (res.status === 401) {
      closeQuietly(tab)
      return { kind: "signin" }
    }
    const body = (await res.json().catch(() => ({}))) as ClaimBody
    if (!res.ok) {
      closeQuietly(tab)
      return { kind: "error", message: res.status === 404 ? OFFER_ENDED : body.error ?? CLAIM_FAILED }
    }
    if (body.redemption_method === "link" && isWebUrl(body.destination_url)) {
      if (tab && !tab.closed) {
        try {
          tab.location.replace(body.destination_url)
          return { kind: "opened", url: body.destination_url }
        } catch {
          closeQuietly(tab)
        }
      }
      return { kind: "blocked", url: body.destination_url }
    }
    closeQuietly(tab)
    // The method changed since the page loaded; hand the response to the existing reveal panel.
    if (typeof body.redemption_method === "string") {
      return { kind: "fallback", data: { ...body, redemption_method: body.redemption_method } }
    }
    return { kind: "error", message: CLAIM_FAILED }
  } catch {
    closeQuietly(tab)
    return { kind: "error", message: CLAIM_FAILED }
  }
}
