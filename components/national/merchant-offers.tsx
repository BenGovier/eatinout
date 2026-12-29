"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowRight, Check, ChevronDown, Clock, Copy, ExternalLink, Loader2, Lock } from "lucide-react"
import type { PublicMerchantOffer } from "@/lib/national/merchants"
import { trackBigBrandsEvent } from "@/lib/national/track-client"
import { OfferShare } from "@/components/national/offer-share"
import { claimAndOpen, type PendingTab } from "@/lib/national/link-offer"

type Revealed = { redemption_method: string; destination_url?: string; voucher_code?: string }

type OfferState =
  | { status: "idle" }
  | { status: "claiming" }
  | { status: "revealed"; data: Revealed }
  | { status: "error"; message: string }

type LinkState =
  | { status: "idle" }
  | { status: "opening" }
  | { status: "opened"; url: string }
  | { status: "blocked"; url: string }
  | { status: "error"; message: string }

const dateFormatter = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" })

function normalise(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9%£]+/g, " ").trim()
}

/** True when the title already states the deal, so the price is shown once rather than twice. */
function titleRepeatsDeal(title: string, dealLabel: string) {
  const t = normalise(title)
  const d = normalise(dealLabel)
  return !d || t === d || t.includes(d) || d.includes(t)
}

function merchantPath(slug: string) {
  return `/big-brands/merchant/${encodeURIComponent(slug)}`
}

function joinHref(merchantSlug: string, offerId: string) {
  const returnUrl = `${merchantPath(merchantSlug)}?offer=${encodeURIComponent(offerId)}&claim=1`
  return `/join?plan=free&returnUrl=${encodeURIComponent(returnUrl)}`
}

function OfferReveal({ data }: { data: Revealed }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!data.voucher_code) return
    try {
      await navigator.clipboard.writeText(data.voucher_code)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-md border border-[#176B4D]/20 bg-[#176B4D]/5 p-3">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-[#176B4D]">
        <Check className="h-4 w-4" aria-hidden="true" />
        Your offer is ready
      </p>
      {data.voucher_code && (
        <div className="flex items-center gap-2">
          <code className="flex-1 truncate rounded-md border border-dashed border-gray-300 bg-white px-3 py-2 font-mono text-base font-bold tracking-wide text-[#20242B]">
            {data.voucher_code}
          </code>
          <button
            type="button"
            onClick={copy}
            className="inline-flex min-h-10 items-center gap-1 rounded-md bg-[#20242B] px-3 text-sm font-semibold text-white hover:bg-black"
          >
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      )}
      {data.destination_url && (
        <a
          href={data.destination_url}
          target="_blank"
          rel="noopener noreferrer sponsored"
          className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-[#20242B] px-4 text-sm font-semibold text-white hover:bg-black"
        >
          {data.voucher_code ? "Go to website to use code" : "Go to website to use offer"}
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      )}
      <p className="text-xs leading-relaxed text-gray-600">Check the terms before you use this offer.</p>
    </div>
  )
}

const viewOfferClass =
  "inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[11px] bg-[#0C5147] px-4 text-base font-bold text-white transition-colors hover:bg-[#0C5147]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0C5147] focus-visible:ring-offset-2 disabled:opacity-80"

function ViewOfferAction({
  merchantName,
  state,
  onView,
  onManualOpen,
}: {
  merchantName: string
  state: LinkState
  onView: () => void
  onManualOpen: () => void
}) {
  const busy = state.status === "opening"
  const label = (
    <>
      {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : null}
      View offer
      {!busy && <ExternalLink className="h-5 w-5" aria-hidden="true" />}
      <span className="sr-only">(opens in a new tab)</span>
    </>
  )

  return (
    <div className="flex flex-col gap-2">
      {state.status === "opened" || state.status === "blocked" ? (
        // After authorisation the destination is known, so later taps (or a blocked tab) use a plain link: no second claim.
        <a href={state.url} target="_blank" rel="noopener noreferrer sponsored" onClick={onManualOpen} className={viewOfferClass}>
          {label}
        </a>
      ) : (
        <button type="button" onClick={onView} disabled={busy} aria-busy={busy} className={viewOfferClass}>
          {label}
        </button>
      )}
      <p className="text-center text-xs font-medium text-gray-600">{`Opens ${merchantName}'s website in a new tab`}</p>
      <p aria-live="polite" className={state.status === "blocked" ? "text-sm font-semibold text-[#20242B]" : "sr-only"}>
        {state.status === "blocked"
          ? `Your browser didn't open a new tab. Tap View offer to go to ${merchantName}'s website.`
          : state.status === "opened"
            ? `${merchantName}'s website opened in a new tab.`
            : ""}
      </p>
    </div>
  )
}

function OfferItem({
  merchantSlug,
  merchantName,
  offer,
  categories,
  state,
  highlighted,
  signedIn,
  linkOnly,
  linkState,
  onGetOffer,
  onViewOffer,
  onManualOpen,
}: {
  merchantSlug: string
  merchantName: string
  offer: PublicMerchantOffer
  categories: string[]
  state: OfferState
  highlighted: boolean
  signedIn: boolean
  linkOnly: boolean
  linkState: LinkState
  onGetOffer: (offerId: string) => void
  onViewOffer: (offerId: string) => void
  onManualOpen: (offerId: string) => void
}) {
  const termsId = `terms-${offer.id}`
  const [termsOpen, setTermsOpen] = useState(false)
  const showTitle = !titleRepeatsDeal(offer.title, offer.deal_label)
  // A reveal means the claim answered with a different method, so the existing panel takes over.
  const oneTap = linkOnly && signedIn && state.status !== "revealed"

  const terms = offer.terms && (
    <div className={oneTap ? "" : "border-t border-gray-100 pt-2"}>
      <button
        type="button"
        aria-expanded={termsOpen}
        aria-controls={termsId}
        onClick={() => setTermsOpen((open) => !open)}
        className="flex min-h-9 w-full items-center justify-between text-sm font-medium text-gray-700 hover:text-[#20242B]"
      >
        Terms and conditions
        <ChevronDown className={`h-4 w-4 transition-transform ${termsOpen ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      <div id={termsId} hidden={!termsOpen} className="whitespace-pre-line pt-1 text-xs leading-relaxed text-gray-600">
        {offer.terms}
      </div>
    </div>
  )

  return (
    <li
      id={`offer-${offer.id}`}
      className={`flex scroll-mt-20 flex-col gap-3 rounded-lg border bg-white p-4 sm:p-5 ${
        highlighted ? "border-[#176B4D]/40" : "border-gray-200/80"
      }`}
    >
      <div className="flex flex-col gap-1.5">
        <h3 className="text-pretty text-xl font-bold leading-tight tracking-tight text-[#176B4D] sm:text-2xl">
          {showTitle ? offer.deal_label : offer.title}
        </h3>
        {showTitle && <p className="text-pretty text-base font-semibold text-[#20242B]">{offer.title}</p>}
        {categories.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 pt-1" aria-label="Offer categories">
            {categories.map((name) => (
              <li key={name} className="rounded bg-[#F0F1F3] px-2 py-0.5 text-xs font-medium text-gray-700">
                {name}
              </li>
            ))}
          </ul>
        )}
        {offer.description && <p className="text-pretty pt-1 text-sm leading-relaxed text-gray-700">{offer.description}</p>}
        {offer.ends_at && (
          <p className="flex items-center gap-1.5 pt-0.5 text-xs font-medium text-gray-600">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {`Ends ${dateFormatter.format(new Date(offer.ends_at))}`}
          </p>
        )}
      </div>

      {oneTap ? (
        <>
          <ViewOfferAction
            merchantName={merchantName}
            state={linkState}
            onView={() => onViewOffer(offer.id)}
            onManualOpen={() => onManualOpen(offer.id)}
          />
          {linkState.status === "error" && (
            <p role="alert" className="text-sm font-semibold text-[#B42318]">
              {linkState.message}
            </p>
          )}
          <div className="flex flex-col gap-1 border-t border-gray-100 pt-2">
            {terms}
            <OfferShare merchantSlug={merchantSlug} merchantName={merchantName} offer={offer} compact />
          </div>
        </>
      ) : state.status === "revealed" ? (
        <OfferReveal data={state.data} />
      ) : (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => onGetOffer(offer.id)}
            disabled={state.status === "claiming"}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-[#20242B] px-4 text-sm font-semibold text-white transition-colors hover:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#20242B] focus-visible:ring-offset-2 disabled:opacity-70"
          >
            {state.status === "claiming" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              !signedIn && <Lock className="h-4 w-4" aria-hidden="true" />
            )}
            {signedIn ? "Get offer" : "Unlock offer"}
            {signedIn && state.status !== "claiming" && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
          </button>
          {!signedIn && (
            <p className="text-center text-xs font-medium text-gray-600">Free account. No card. No subscription.</p>
          )}
        </div>
      )}
      {!oneTap && state.status === "error" && (
        <p role="alert" className="text-sm font-semibold text-[#B42318]">
          {state.message}
        </p>
      )}

      {!oneTap && (
        <>
          <OfferShare merchantSlug={merchantSlug} merchantName={merchantName} offer={offer} />
          {terms}
        </>
      )}
    </li>
  )
}

export function MerchantOffers({
  merchantSlug,
  merchantName,
  offers,
  signedIn = false,
  categoriesByOffer = {},
  linkOnlyOfferIds = [],
}: {
  merchantSlug: string
  merchantName: string
  offers: PublicMerchantOffer[]
  linkOnlyOfferIds?: string[]
  /** Only chooses the button wording and skips a claim request that would be refused; the claim API still checks sign-in. */
  signedIn?: boolean
  categoriesByOffer?: Record<string, string[]>
}) {
  const router = useRouter()
  const [states, setStates] = useState<Record<string, OfferState>>({})
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null)
  const autoClaimStarted = useRef(false)

  const setOfferState = (offerId: string, state: OfferState) => setStates((prev) => ({ ...prev, [offerId]: state }))

  const startRegistration = useCallback(
    (offerId: string) => {
      trackBigBrandsEvent("registration_started", merchantSlug, offerId)
      router.push(joinHref(merchantSlug, offerId))
    },
    [merchantSlug, router],
  )

  const claim = useCallback(
    async (offerId: string, { fromReturn }: { fromReturn: boolean }) => {
      setOfferState(offerId, { status: "claiming" })
      try {
        // The claim endpoint revalidates sign-in, availability and redemption details on every request.
        const res = await fetch(`/api/big-brands/${encodeURIComponent(offerId)}/claim`, {
          method: "POST",
          credentials: "same-origin",
        })
        if (res.status === 401) {
          setOfferState(offerId, { status: "idle" })
          if (fromReturn) return
          startRegistration(offerId)
          return
        }
        const body = (await res.json().catch(() => ({}))) as Revealed & { error?: string }
        if (!res.ok) {
          setOfferState(offerId, {
            status: "error",
            message:
              res.status === 404
                ? "Sorry, this offer is no longer available."
                : body.error ?? "We couldn't get this offer. Please try again.",
          })
          return
        }
        setOfferState(offerId, { status: "revealed", data: body })
        trackBigBrandsEvent("offer_claim", merchantSlug, offerId)
      } catch {
        setOfferState(offerId, { status: "error", message: "We couldn't get this offer. Please try again." })
      }
    },
    [merchantSlug, startRegistration],
  )

  const handleGetOffer = (offerId: string) => {
    trackBigBrandsEvent("offer_click", merchantSlug, offerId)
    if (!signedIn) {
      setOfferState(offerId, { status: "claiming" })
      startRegistration(offerId)
      return
    }
    void claim(offerId, { fromReturn: false })
  }

  const [linkStates, setLinkStates] = useState<Record<string, LinkState>>({})
  const linkInFlight = useRef(new Set<string>())
  const linkOnly = new Set(linkOnlyOfferIds)
  const setLinkState = (offerId: string, state: LinkState) => setLinkStates((prev) => ({ ...prev, [offerId]: state }))

  const handleViewOffer = (offerId: string) => {
    // A ref, not state, so a second tap in the same frame is ignored before React re-renders.
    if (linkInFlight.current.has(offerId)) return
    linkInFlight.current.add(offerId)
    trackBigBrandsEvent("offer_click", merchantSlug, offerId)
    setLinkState(offerId, { status: "opening" })
    void claimAndOpen({
      offerId,
      merchantName,
      openTab: () => window.open("about:blank", "_blank") as PendingTab | null,
    })
      .then((result) => {
        switch (result.kind) {
          case "opened":
          case "blocked":
            setLinkState(offerId, { status: result.kind, url: result.url })
            trackBigBrandsEvent("offer_claim", merchantSlug, offerId)
            return
          case "signin":
            setLinkState(offerId, { status: "idle" })
            startRegistration(offerId)
            return
          case "fallback":
            setLinkState(offerId, { status: "idle" })
            setOfferState(offerId, { status: "revealed", data: result.data })
            trackBigBrandsEvent("offer_claim", merchantSlug, offerId)
            return
          case "error":
            setLinkState(offerId, { status: "error", message: result.message })
        }
      })
      .finally(() => linkInFlight.current.delete(offerId))
  }

  const handleManualOpen = (offerId: string) => trackBigBrandsEvent("offer_click", merchantSlug, offerId)

  useEffect(() => {
    trackBigBrandsEvent("merchant_view", merchantSlug)
  }, [merchantSlug])

  useEffect(() => {
    if (autoClaimStarted.current) return
    const params = new URLSearchParams(window.location.search)
    const offerId = params.get("offer")
    if (!offerId || !offers.some((offer) => offer.id === offerId)) return
    autoClaimStarted.current = true
    setSelectedOfferId(offerId)
    document.getElementById(`offer-${offerId}`)?.scrollIntoView({ block: "center" })

    if (params.get("claim") === "1") {
      // Drop the flag so a refresh or shared link never re-claims on its own.
      params.delete("claim")
      const query = params.toString()
      window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`)
      // Browsers block a new tab without a tap, so link-only offers stay highlighted and wait for "View offer".
      if (linkOnlyOfferIds.includes(offerId)) return
      void claim(offerId, { fromReturn: true })
    }
  }, [claim, offers, linkOnlyOfferIds])

  return (
    <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
      {offers.map((offer) => (
        <OfferItem
          key={offer.id}
          merchantSlug={merchantSlug}
          merchantName={merchantName}
          offer={offer}
          categories={categoriesByOffer[offer.id] ?? []}
          state={states[offer.id] ?? { status: "idle" }}
          highlighted={selectedOfferId === offer.id}
          signedIn={signedIn}
          linkOnly={linkOnly.has(offer.id)}
          linkState={linkStates[offer.id] ?? { status: "idle" }}
          onGetOffer={handleGetOffer}
          onViewOffer={handleViewOffer}
          onManualOpen={handleManualOpen}
        />
      ))}
    </ul>
  )
}
