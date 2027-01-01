"use client"

import { useEffect, useState } from "react"
import { PremiumButton, useDish25Offer } from "@/components/dish25/offer-provider"

/** Shows once the hero leaves view, and hides while any other CTA, the footer or the code dialog is on screen. */
export function StickyPremiumCta() {
  const { dialogOpen } = useDish25Offer()
  const [blocked, setBlocked] = useState(true)

  useEffect(() => {
    const targets = Array.from(document.querySelectorAll<HTMLElement>("[data-d25-hero], [data-d25-avoid]"))
    if (targets.length === 0 || typeof IntersectionObserver === "undefined") return
    const visible = new Set<Element>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target)
          else visible.delete(entry.target)
        }
        setBlocked(visible.size > 0)
      },
      // The bottom margin reserves the bar's own height, so it hides before it would overlap a CTA.
      { rootMargin: "0px 0px -88px 0px" },
    )
    targets.forEach((target) => observer.observe(target))
    return () => observer.disconnect()
  }, [])

  const shown = !blocked && !dialogOpen

  return (
    <div className="d25-sticky" data-visible={shown ? "true" : "false"} aria-hidden={!shown} inert={!shown}>
      <p className="d25-sticky-copy">
        <span>Membership</span>
        <strong>25% off with DISH25</strong>
      </p>
      <PremiumButton location="sticky" label="Get 25% off" className="d25-btn d25-btn--primary d25-btn--small" />
    </div>
  )
}
