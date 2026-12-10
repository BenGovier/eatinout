"use client"

import { useState } from "react"
import Link from "next/link"
import { Menu, X } from "lucide-react"
import { HOME_ROUTES } from "@/components/homepage/routes"

const navLinks = [
  { href: HOME_ROUTES.national, label: "National offers", event: "home_national_cta_click" },
  { href: HOME_ROUTES.local, label: "Local offers", event: "home_local_cta_click" },
  { href: HOME_ROUTES.map, label: "Map" },
]

export function HomeHeader() {
  const [open, setOpen] = useState(false)

  return (
    <header className="sticky top-0 z-50 w-full border-b border-[var(--eo-line)] bg-[var(--eo-white-95)] backdrop-blur supports-[backdrop-filter]:bg-[var(--eo-white-85)]">
      <nav aria-label="Main" className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-4 px-4 md:px-6 lg:h-[72px] lg:px-8">
        <Link href="/" className="flex min-h-11 shrink-0 items-center" aria-label="EatinOut home">
          <img src="/images/eatinoutlogo.webp" alt="EatinOut" width={140} height={36} className="h-8 w-auto lg:h-9" />
        </Link>

        <ul className="hidden items-center gap-8 lg:flex">
          {navLinks.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                data-home-event={link.event}
                data-home-location="header"
                className="relative py-2 text-sm font-semibold text-[var(--eo-ink)] transition-colors duration-200 after:absolute after:inset-x-0 after:-bottom-0.5 after:h-0.5 after:origin-left after:scale-x-0 after:rounded-full after:bg-[var(--eo-red)] after:transition-transform after:duration-200 hover:text-[var(--eo-red)] hover:after:scale-x-100"
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-1 lg:gap-3">
          <Link
            href={HOME_ROUTES.signIn}
            className="flex min-h-11 items-center rounded-full px-3 text-sm font-semibold text-[var(--eo-ink)] transition-colors hover:text-[var(--eo-red)]"
          >
            Log in
          </Link>
          <Link
            href={HOME_ROUTES.freeSignup}
            data-home-event="home_registration_start"
            data-home-location="header"
            className="eo-btn hidden min-h-11 items-center rounded-full bg-[var(--eo-red)] px-5 text-sm font-bold text-[var(--eo-white)] hover:bg-[var(--eo-red-hover)] sm:inline-flex"
          >
            Create free account
          </Link>
          <button
            type="button"
            className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--eo-ink)] transition-colors hover:bg-[var(--eo-cream)] lg:hidden"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="home-mobile-menu"
            aria-label={open ? "Close menu" : "Open menu"}
          >
            {open ? <X className="h-6 w-6" aria-hidden="true" /> : <Menu className="h-6 w-6" aria-hidden="true" />}
          </button>
        </div>
      </nav>

      <div
        id="home-mobile-menu"
        hidden={!open}
        className="border-t border-[var(--eo-line)] bg-[var(--eo-white)] lg:hidden"
      >
        <ul className="mx-auto flex max-w-[1200px] flex-col px-4 py-2 md:px-6">
          {navLinks.map((link) => (
            <li key={link.href} className="border-b border-[var(--eo-line)] last:border-0">
              <Link
                href={link.href}
                data-home-event={link.event}
                data-home-location="mobile_menu"
                onClick={() => setOpen(false)}
                className="flex min-h-12 items-center text-base font-semibold text-[var(--eo-ink)]"
              >
                {link.label}
              </Link>
            </li>
          ))}
          <li className="py-3">
            <Link
              href={HOME_ROUTES.freeSignup}
              data-home-event="home_registration_start"
              data-home-location="mobile_menu"
              onClick={() => setOpen(false)}
              className="eo-btn flex min-h-12 items-center justify-center rounded-full bg-[var(--eo-red)] text-base font-bold text-[var(--eo-white)]"
            >
              Create free account
            </Link>
          </li>
        </ul>
      </div>
    </header>
  )
}
