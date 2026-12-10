"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"

/** Pauses the CSS marquee while it is off-screen so it never animates unseen. */
export function BrandMarquee({ count, children }: { count: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [offscreen, setOffscreen] = useState(true)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new IntersectionObserver(([entry]) => setOffscreen(!entry.isIntersecting))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={ref} className="eo-marquee" data-offscreen={offscreen ? "true" : "false"}>
      <div className="eo-marquee-track" style={{ ["--eo-marquee-duration" as string]: `${Math.max(24, count * 4)}s` }}>
        {children}
      </div>
    </div>
  )
}
