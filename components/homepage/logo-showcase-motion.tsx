"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { Pause, Play } from "lucide-react"

/**
 * Adds behaviour to server-rendered logo rows: speed derived from the measured roster width,
 * pause/play, pause on touch, offscreen and hidden tabs, and a static layout when nothing overflows.
 */
export function LogoShowcaseMotion({
  isStatic,
  initialDuration,
  speed,
  children,
}: {
  isStatic: boolean
  initialDuration: number
  speed: number
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [paused, setPaused] = useState(false)
  const [offscreen, setOffscreen] = useState(false)
  const [fits, setFits] = useState(isStatic)
  const [duration, setDuration] = useState(initialDuration)

  useEffect(() => {
    const el = ref.current
    if (!el || isStatic) return

    const measure = () => {
      const group = el.querySelector<HTMLElement>(".eo-logo-group")
      if (!group) return
      const width = group.getBoundingClientRect().width
      setFits(width <= el.clientWidth)
      setDuration(Math.max(8, width / speed))
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(el)

    const intersection = new IntersectionObserver(([entry]) => setOffscreen(!entry.isIntersecting))
    intersection.observe(el)

    const onVisibility = () => {
      if (document.hidden) setOffscreen(true)
      else {
        const rect = el.getBoundingClientRect()
        setOffscreen(!(rect.bottom > 0 && rect.top < window.innerHeight))
      }
    }
    document.addEventListener("visibilitychange", onVisibility)

    return () => {
      resize.disconnect()
      intersection.disconnect()
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [isStatic, speed])

  const staticLayout = isStatic || fits

  return (
    <div
      ref={ref}
      className="eo-logos"
      data-static={staticLayout ? "true" : "false"}
      data-paused={paused ? "true" : "false"}
      data-offscreen={offscreen ? "true" : "false"}
      style={{ ["--eo-logo-duration" as string]: `${duration.toFixed(1)}s` }}
      onTouchStart={(event) => {
        if (!(event.target as Element).closest("button")) setPaused(true)
      }}
    >
      {children}
      {!staticLayout && (
        <button
          type="button"
          className="eo-logo-toggle"
          aria-pressed={paused}
          aria-label={paused ? "Play logo animation" : "Pause logo animation"}
          onClick={() => setPaused((value) => !value)}
        >
          {paused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
        </button>
      )}
    </div>
  )
}
