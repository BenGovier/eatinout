"use client"

import { useState } from "react"
import Link from "next/link"
import { Menu, X } from "lucide-react"
import { HOME_ROUTES } from "@/components/homepage/routes"

const navLinks = [
  { href: HOME_ROUTES.national, label: "Big chain offers", event: "home_national_cta_click" },
  { href: HOME_ROUTES.local, label: "Independent offers", event: "home_local_cta_click" },
  { href: HOME_ROUTES.howItWorks, label: "How it works" },
]

export function HomeHeader() {
  const [open, setOpen] = useState(false)

  return (
    <header className="sticky top-0 z-50 w-full border-b border-[var(--eo-line)] bg-[var(--eo-white-95)] backdrop-blur supports-[backdrop-filter]:bg-[var(--eo-white-85)]">
      <nav aria-label="Main" className="mx-auto flex h-[60px] max-w-[1180px] items-center justify-between gap-2 px-4 md:h-16 md:gap-6 md:px-6">
        <Link href="/" className="flex min-h-11 shrink-0 items-center" aria-label="EatinOut home">
          <img src="/images/eatinoutlogo.webp" alt="EatinOut" width={148} height={38} className="h-auto w-[136px] md:w-[148px]" />
        </Link>

        <ul className="hidden items-center gap-6 md:flex">
          {navLinks.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                data-home-event={link.event}
                data-home-location="header"
                className="py-2 text-sm font-bold text-[var(--eo-ink)] transition-colors duration-150 hover:text-[var(--eo-red)]"
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-3 md:gap-6">
          <Link
            href={HOME_ROUTES.signIn}
            className="flex min-h-11 items-center text-sm font-bold text-[var(--eo-ink)] transition-colors hover:text-[var(--eo-red)]"
          >
            Log in
          </Link>
          <Link
            href={HOME_ROUTES.freeSignup}
            data-home-event="home_registration_start"
            data-home-location="header"
            className="eo-btn eo-btn-sm eo-btn-sm-desktop"
          >
            Create free account
          </Link>
          <button
            type="button"
            className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--eo-ink)] md:hidden"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="home-mobile-menu"
            aria-label={open ? "Close menu" : "Open menu"}
          >
            {open ? <X className="h-6 w-6" aria-hidden="true" /> : <Menu className="h-6 w-6" aria-hidden="true" />}
          </button>
        </div>
      </nav>

      <div id="home-mobile-menu" hidden={!open} className="border-t border-[var(--eo-line)] bg-[var(--eo-white)] md:hidden">
        <ul className="flex flex-col px-4 py-2">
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
              className="eo-btn w-full"
            >
              Create free account
            </Link>
          </li>
        </ul>
      </div>
    </header>
  )
}
