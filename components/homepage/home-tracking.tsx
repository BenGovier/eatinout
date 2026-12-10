"use client"

import { useEffect } from "react"

// One delegated listener for the whole homepage, so links stay server-rendered.
// Events go to the existing GTM dataLayer (consent is handled by the GTM container) and
// carry no personal data. Each event/label pair is counted at most once per page view.
const sent = new Set<string>()

function push(payload: Record<string, string>) {
  const key = Object.values(payload).join("|")
  if (sent.has(key)) return
  sent.add(key)
  const w = window as unknown as { dataLayer?: Record<string, unknown>[] }
  w.dataLayer = w.dataLayer || []
  w.dataLayer.push(payload)
}

export function HomeTracking() {
  useEffect(() => {
    function onClick(event: MouseEvent) {
      const target = event.target as Element | null
      if (!target?.closest) return

      const merchant = target.closest<HTMLElement>("[data-merchant-slug]")
      if (merchant?.dataset.merchantSlug) {
        const section = merchant.closest<HTMLElement>("[data-home-section]")?.dataset.homeSection ?? "unknown"
        push({ event: "home_merchant_click", merchant_slug: merchant.dataset.merchantSlug, section })
        return
      }

      const tracked = target.closest<HTMLElement>("[data-home-event]")
      if (tracked?.dataset.homeEvent) {
        push({ event: tracked.dataset.homeEvent, location: tracked.dataset.homeLocation ?? "unknown" })
      }
    }
    document.addEventListener("click", onClick)
    return () => document.removeEventListener("click", onClick)
  }, [])

  return null
}
