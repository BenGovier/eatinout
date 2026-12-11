"use client"

import { useEffect } from "react"

/**
 * Lightweight scroll reveals. Content is fully visible without JavaScript; motion is only armed after
 * hydration, never for reduced-motion users, and sections already on screen are revealed immediately.
 */
export function HomeMotion() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".eo-home")
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    if (!("IntersectionObserver" in window)) return

    const targets = [...root.querySelectorAll<HTMLElement>("[data-reveal]")]
    const reveal = (el: HTMLElement) => {
      el.dataset.revealed = "true"
    }

    for (const el of targets) {
      const rect = el.getBoundingClientRect()
      if (rect.top < window.innerHeight * 0.92) reveal(el)
    }
    root.dataset.motion = "on"

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          reveal(entry.target as HTMLElement)
          observer.unobserve(entry.target)
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    )
    for (const el of targets) if (!el.dataset.revealed) observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return null
}
