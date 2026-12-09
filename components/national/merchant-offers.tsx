"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Check, ChevronDown, Copy, ExternalLink, Loader2 } from "lucide-react"
import type { PublicMerchantOffer } from "@/lib/national/merchants"
import { trackBigBrandsEvent } from "@/lib/national/track-client"

type Revealed = { redemption_method: string; destination_url?: string; voucher_code?: string }

type OfferState =
  | { status: "idle" }
  | { status: "claiming" }
  | { status: "revealed"; data: Revealed }
  | { status: "error"; message: string }

const dateFormatter = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" })

function merchantPath(slug: string) {
  return `/big-brands/merchant/${encodeURIComponent(slug)}`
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
    <div className="flex flex-col gap-2 rounded-xl border border-[#DC3545]/20 bg-[#DC3545]/5 p-3">
      <p className="text-sm font-bold text-gray-900">Your offer is ready</p>
      {data.voucher_code && (
        <div className="flex items-center gap-2">
          <code className="flex-1 truncate rounded-lg border border-dashed border-[#DC3545]/40 bg-white px-3 py-2 font-mono text-base font-bold tracking-wide text-gray-900">
            {data.voucher_code}
          </code>
          <button
            type="button"
            onClick={copy}
            className="inline-flex items-center gap-1 rounded-lg bg-gray-900 px-3 py-2 text-sm font-semibold text-white"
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
          className="inline-flex items-center justify-center gap-1 rounded-full bg-[#DC3545] px-4 py-2.5 text-sm font-bold text-white"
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

function OfferItem({
  offer,
  state,
  highlighted,
  onGetOffer,
}: {
  offer: PublicMerchantOffer
  state: OfferState
  highlighted: boolean
  onGetOffer: (offerId: string) => void
}) {
  const termsId = `terms-${offer.id}`
  const [termsOpen, setTermsOpen] = useState(false)

  return (
    <li
      id={`offer-${offer.id}`}
      className={`flex scroll-mt-20 flex-col gap-3 rounded-2xl border bg-white p-4 shadow-sm ${
        highlighted ? "border-[#DC3545]" : "border-gray-100"
      }`}
    >
      <div className="flex flex-col gap-1">
        <h3 className="text-pretty text-base font-extrabold text-gray-900">{offer.title}</h3>
        {offer.deal_label !== offer.title && <p className="text-sm font-semibold text-[#DC3545]">{offer.deal_label}</p>}
        {offer.description && <p className="text-pretty text-sm leading-relaxed text-gray-700">{offer.description}</p>}
        {offer.ends_at && (
          <p className="text-xs font-semibold text-gray-600">{`Ends ${dateFormatter.format(new Date(offer.ends_at))}`}</p>
        )}
      </div>

      {state.status === "revealed" ? (
        <OfferReveal data={state.data} />
      ) : (
        <button
          type="button"
          onClick={() => onGetOffer(offer.id)}
          disabled={state.status === "claiming"}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-[#DC3545] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-70"
        >
          {state.status === "claiming" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Get offer
        </button>
      )}
      {state.status === "error" && (
        <p role="alert" className="text-sm font-semibold text-[#DC3545]">
          {state.message}
        </p>
      )}

      {offer.terms && (
        <div className="border-t border-gray-100 pt-2">
          <button
            type="button"
            aria-expanded={termsOpen}
            aria-controls={termsId}
            onClick={() => setTermsOpen((open) => !open)}
            className="flex w-full items-center justify-between py-1 text-sm font-semibold text-gray-700"
          >
            Terms and conditions
            <ChevronDown className={`h-4 w-4 transition-transform ${termsOpen ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
          <div id={termsId} hidden={!termsOpen} className="whitespace-pre-line pt-1 text-xs leading-relaxed text-gray-600">
            {offer.terms}
          </div>
        </div>
      )}
    </li>
  )
}

export function MerchantOffers({
  merchantSlug,
  offers,
}: {
  merchantSlug: string
  merchantName: string
  offers: PublicMerchantOffer[]
}) {
  const router = useRouter()
  const [states, setStates] = useState<Record<string, OfferState>>({})
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null)
  const autoClaimStarted = useRef(false)

  const setOfferState = (offerId: string, state: OfferState) => setStates((prev) => ({ ...prev, [offerId]: state }))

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
          trackBigBrandsEvent("registration_started", merchantSlug, offerId)
          const returnUrl = `${merchantPath(merchantSlug)}?offer=${encodeURIComponent(offerId)}&claim=1`
          router.push(`/join?plan=free&returnUrl=${encodeURIComponent(returnUrl)}`)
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
    [merchantSlug, router],
  )

  const handleGetOffer = (offerId: string) => {
    trackBigBrandsEvent("offer_click", merchantSlug, offerId)
    void claim(offerId, { fromReturn: false })
  }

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
      void claim(offerId, { fromReturn: true })
    }
  }, [claim, offers])

  return (
    <ul className="flex flex-col gap-3">
      {offers.map((offer) => (
        <OfferItem
          key={offer.id}
          offer={offer}
          state={states[offer.id] ?? { status: "idle" }}
          highlighted={selectedOfferId === offer.id}
          onGetOffer={handleGetOffer}
        />
      ))}
    </ul>
  )
}
