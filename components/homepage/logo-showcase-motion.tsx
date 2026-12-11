"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { Pause, Play } from "lucide-react"

/** Each row completes one full loop of its segment in this time, whatever the tile size. */
const LOOP_SECONDS = 40
/** After a swipe or wheel gesture, wait this long before the rows drift again. */
const RESUME_AFTER_MS = 2500

/**
 * Drives the rows by scroll position rather than CSS transforms, so the same element can be swiped natively.
 * Each row holds its segment twice; wrapping by exactly one segment width makes the loop seamless in both directions.
 */
export function LogoShowcaseMotion({ children, label }: { children: ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [paused, setPaused] = useState(false)
  const pausedRef = useRef(false)

  useEffect(() => {
    pausedRef.current = paused
  }, [paused])

  useEffect(() => {
    const root = ref.current
    if (!root) return

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    const rows = [...root.querySelectorAll<HTMLElement>(".eo-logo-row")].map((el) => ({
      el,
      direction: el.dataset.direction === "reverse" ? -1 : 1,
      position: 0,
      segment: 0,
    }))

    let hovering = false
    let focused = false
    let visible = true
    let interactingUntil = 0
    let frame = 0
    let last = 0

    const measure = () => {
      for (const row of rows) {
        const group = row.el.querySelector<HTMLElement>(".eo-logo-group")
        const previous = row.segment
        row.segment = group ? group.offsetWidth : 0
        if (!previous && row.segment) {
          row.position = row.direction === -1 ? row.segment : 0
          row.el.scrollLeft = row.position
        }
      }
    }

    const wrap = (row: (typeof rows)[number]) => {
      if (!row.segment) return
      if (row.position >= row.segment) row.position -= row.segment
      else if (row.position < 0) row.position += row.segment
    }

    const tick = (time: number) => {
      const dt = last ? Math.min(time - last, 64) / 1000 : 0
      last = time
      const userActive = time < interactingUntil
      const moving = !pausedRef.current && !hovering && !focused && visible && !reducedMotion.matches && !userActive

      for (const row of rows) {
        if (!row.segment) continue
        if (moving) {
          row.position += row.direction * (row.segment / LOOP_SECONDS) * dt
          wrap(row)
          row.el.scrollLeft = row.position
        } else {
          // Follow manual swipes and keep the loop endless in either direction once the gesture settles.
          row.position = row.el.scrollLeft
          if (!userActive && (row.position >= row.segment || row.position <= 0)) {
            wrap(row)
            if (row.position === 0) row.position = row.segment
            row.el.scrollLeft = row.position
          }
        }
      }
      frame = requestAnimationFrame(tick)
    }

    const markInteraction = () => {
      interactingUntil = performance.now() + RESUME_AFTER_MS
    }
    const onEnter = (event: PointerEvent) => {
      if (event.pointerType === "mouse") hovering = true
    }
    const onLeave = () => {
      hovering = false
    }
    const onFocusIn = () => {
      focused = true
    }
    const onFocusOut = () => {
      focused = root.contains(document.activeElement)
    }

    measure()
    const resize = new ResizeObserver(measure)
    for (const row of rows) resize.observe(row.el)
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && !document.hidden
    })
    intersection.observe(root)
    const onVisibility = () => {
      visible = !document.hidden
    }

    root.addEventListener("pointerenter", onEnter)
    root.addEventListener("pointerleave", onLeave)
    root.addEventListener("focusin", onFocusIn)
    root.addEventListener("focusout", onFocusOut)
    for (const row of rows) {
      row.el.addEventListener("pointerdown", markInteraction, { passive: true })
      row.el.addEventListener("touchmove", markInteraction, { passive: true })
      row.el.addEventListener("wheel", markInteraction, { passive: true })
    }
    document.addEventListener("visibilitychange", onVisibility)
    frame = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      intersection.disconnect()
      root.removeEventListener("pointerenter", onEnter)
      root.removeEventListener("pointerleave", onLeave)
      root.removeEventListener("focusin", onFocusIn)
      root.removeEventListener("focusout", onFocusOut)
      for (const row of rows) {
        row.el.removeEventListener("pointerdown", markInteraction)
        row.el.removeEventListener("touchmove", markInteraction)
        row.el.removeEventListener("wheel", markInteraction)
      }
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [])

  return (
    <div ref={ref} className="eo-logos" role="region" aria-label={label} data-paused={paused ? "true" : "false"}>
      {children}
      <button
        type="button"
        className="eo-logo-toggle"
        aria-pressed={paused}
        aria-label={paused ? "Play logo animation" : "Pause logo animation"}
        onClick={() => setPaused((value) => !value)}
      >
        {paused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
      </button>
    </div>
  )
}
