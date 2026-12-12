"use client"

import { useEffect, useId, useRef, useState } from "react"
import Link from "next/link"
import {
  CONSENT_CHANGE_EVENT,
  CONSENT_COOKIE,
  CONSENT_MAX_AGE_SECONDS,
  OPEN_PREFERENCES_EVENT,
  readBrowserConsent,
  serializeConsent,
  type ConsentChoice,
} from "@/lib/consent"

type ConsentWindow = Window & { eoApplyConsent?: (choice: { a: boolean; m: boolean }) => void }

// Accept and reject share one style so neither is visually favoured.
const choiceButton =
  "inline-flex min-h-11 flex-1 items-center justify-center rounded-md bg-[#20242B] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#20242B]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#176B4D] focus-visible:ring-offset-2"
const linkButton =
  "text-sm font-semibold text-[#176B4D] underline underline-offset-2 hover:text-[#176B4D]/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#176B4D] focus-visible:ring-offset-2 rounded-sm"

const OPTIONAL_COOKIES = ["_ga", "_gid", "_gat", "_gcl", "_fbp", "_fbc"]

function clearOptionalCookies() {
  const host = window.location.hostname
  const domains = ["", host, `.${host}`, `.${host.split(".").slice(-2).join(".")}`]
  for (const entry of document.cookie.split("; ")) {
    const name = entry.split("=")[0]
    if (!OPTIONAL_COOKIES.some((prefix) => name.startsWith(prefix))) continue
    for (const domain of domains) {
      document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ""}`
    }
  }
}

function saveConsent(choice: ConsentChoice, previous: ConsentChoice | null) {
  const secure = window.location.protocol === "https:" ? "; Secure" : ""
  document.cookie = `${CONSENT_COOKIE}=${serializeConsent(choice)}; Max-Age=${CONSENT_MAX_AGE_SECONDS}; path=/; SameSite=Lax${secure}`

  if (!choice.analytics) {
    try {
      sessionStorage.removeItem("eo_shared_via")
    } catch {
      // Nothing stored.
    }
    void fetch("/api/consent/visitor", { method: "DELETE", keepalive: true }).catch(() => {})
  }

  const withdrawn = (previous?.analytics && !choice.analytics) || (previous?.marketing && !choice.marketing)
  if (withdrawn) {
    // Tags that already loaded can't be unloaded in place, so remove their cookies and reload without them.
    clearOptionalCookies()
    window.location.reload()
    return
  }
  ;(window as ConsentWindow).eoApplyConsent?.({ a: choice.analytics, m: choice.marketing })
  window.dispatchEvent(new CustomEvent(CONSENT_CHANGE_EVENT, { detail: choice }))
}

function Toggle({
  id,
  label,
  description,
  checked,
  onChange,
}: {
  id: string
  label: string
  description: string
  checked: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-t border-[#20242B]/10 py-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-sm font-semibold text-[#20242B]">
          {label}
        </label>
        <p id={`${id}-desc`} className="text-sm leading-relaxed text-[#20242B]/70">
          {description}
        </p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={`${id}-desc`}
        onClick={() => onChange(!checked)}
        className={`relative mt-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#176B4D] focus-visible:ring-offset-2 ${
          checked ? "bg-[#176B4D]" : "bg-[#20242B]/25"
        }`}
      >
        <span className="sr-only">{checked ? "On" : "Off"}</span>
        <span
          aria-hidden="true"
          className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  )
}

export function CookieConsent() {
  const headingId = useId()
  const [open, setOpen] = useState(false)
  const [managing, setManaging] = useState(false)
  const [current, setCurrent] = useState<ConsentChoice | null>(null)
  const [draft, setDraft] = useState<ConsentChoice>({ analytics: false, marketing: false })
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const existing = readBrowserConsent()
    setCurrent(existing)
    if (!existing) setOpen(true)

    const openPreferences = () => {
      const saved = readBrowserConsent()
      setCurrent(saved)
      setDraft(saved ?? { analytics: false, marketing: false })
      setManaging(true)
      setOpen(true)
    }
    window.addEventListener(OPEN_PREFERENCES_EVENT, openPreferences)
    return () => window.removeEventListener(OPEN_PREFERENCES_EVENT, openPreferences)
  }, [])

  useEffect(() => {
    if (open && managing) panelRef.current?.focus()
  }, [open, managing])

  if (!open) return null

  const decide = (choice: ConsentChoice) => {
    saveConsent(choice, current)
    setCurrent(choice)
    setOpen(false)
    setManaging(false)
  }

  return (
    <div
      ref={panelRef}
      role="region"
      aria-labelledby={headingId}
      tabIndex={-1}
      className="fixed inset-x-0 bottom-0 z-[60] p-3 outline-none sm:bottom-4 sm:left-4 sm:right-auto sm:max-w-md sm:p-0"
    >
      <div className="flex flex-col gap-3 rounded-lg border border-[#20242B]/10 bg-white p-4 text-[#20242B] shadow-lg">
        <h2 id={headingId} className="text-base font-semibold text-balance">
          {managing ? "Cookie preferences" : "Cookies on EatinOut"}
        </h2>
        <p className="text-sm leading-relaxed text-[#20242B]/80 text-pretty">
          We use essential cookies to keep you signed in. With your permission we&apos;d also use analytics cookies to
          see how offers are found and shared, and marketing cookies to measure our ads.{" "}
          <Link href="/privacy#cookies" className="font-semibold text-[#176B4D] underline underline-offset-2">
            Cookie policy
          </Link>
        </p>

        {managing && (
          <div className="flex flex-col">
            <div className="flex items-start justify-between gap-4 border-t border-[#20242B]/10 py-3">
              <div className="flex flex-col gap-1">
                <p className="text-sm font-semibold">Essential</p>
                <p className="text-sm leading-relaxed text-[#20242B]/70">
                  Sign-in, security and remembering this choice. Always on.
                </p>
              </div>
              <span className="mt-1 text-xs font-semibold text-[#20242B]/60">Always on</span>
            </div>
            <Toggle
              id={`${headingId}-analytics`}
              label="Analytics"
              description="Google Tag Manager and an EatinOut visitor cookie (30 days) that credits shared offer links."
              checked={draft.analytics}
              onChange={(analytics) => setDraft((value) => ({ ...value, analytics }))}
            />
            <Toggle
              id={`${headingId}-marketing`}
              label="Marketing"
              description="Meta Pixel, used to measure our advertising."
              checked={draft.marketing}
              onChange={(marketing) => setDraft((value) => ({ ...value, marketing }))}
            />
          </div>
        )}

        <div className="flex gap-2">
          <button type="button" className={choiceButton} onClick={() => decide({ analytics: false, marketing: false })}>
            Reject optional
          </button>
          <button type="button" className={choiceButton} onClick={() => decide({ analytics: true, marketing: true })}>
            Accept all
          </button>
        </div>
        <div className="flex items-center justify-center gap-4">
          {managing ? (
            <>
              <button type="button" className={linkButton} onClick={() => decide(draft)}>
                Save my choices
              </button>
              {current && (
                <button
                  type="button"
                  className={linkButton}
                  onClick={() => {
                    setManaging(false)
                    setOpen(false)
                  }}
                >
                  Close
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              className={linkButton}
              onClick={() => {
                setDraft(current ?? { analytics: false, marketing: false })
                setManaging(true)
              }}
            >
              Manage preferences
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export function CookiePreferencesButton({ className }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_PREFERENCES_EVENT))}
      className={className ?? "underline underline-offset-2 hover:opacity-80"}
    >
      Cookie preferences
    </button>
  )
}
