"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { HOME_ROUTES } from "@/components/homepage/routes"

const HIDE_WHEN_VISIBLE = ["hero-cta", "final-cta", "home-footer"]

/** Mobile only. Appears after the hero CTAs scroll away; hides near the final CTA and footer. */
export function StickyCta() {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const targets = HIDE_WHEN_VISIBLE.map((id) => document.getElementById(id)).filter(
      (el): el is HTMLElement => el !== null,
    )
    if (targets.length === 0) return
    const onScreen = new Set<string>()
    let pastHero = false

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = entry.target.id
        if (entry.isIntersecting) onScreen.add(id)
        else onScreen.delete(id)
        if (id === "hero-cta") pastHero = !entry.isIntersecting && entry.boundingClientRect.top < 0
      }
      setVisible(pastHero && onScreen.size === 0)
    })
    targets.forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [])

  return (
    <div
      data-visible={visible ? "true" : "false"}
      aria-hidden={!visible}
      className="eo-sticky fixed inset-x-0 bottom-0 z-40 border-t border-[var(--eo-line)] bg-[var(--eo-white)] px-4 pt-3 md:hidden"
      style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
    >
      <Link
        href={HOME_ROUTES.freeSignup}
        tabIndex={visible ? undefined : -1}
        data-home-event="home_registration_start"
        data-home-location="sticky_mobile"
        className="eo-btn flex min-h-12 items-center justify-center rounded-full bg-[var(--eo-red)] text-base font-bold text-[var(--eo-white)]"
      >
        Create free account
      </Link>
    </div>
  )
}
