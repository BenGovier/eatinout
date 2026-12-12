"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Check, MessageCircle, Share2 } from "lucide-react"
import type { PublicMerchantOffer } from "@/lib/national/merchants"
import { offerHeadline, offerShareText, offerShareUrl, type ShareChannel } from "@/lib/national/offer-share"
import { trackOfferShare } from "@/lib/national/track-client"

type CopyState = "idle" | "copied" | "failed"

const actionClass =
  "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md border border-[#20242B]/15 bg-white px-3 text-sm font-semibold text-[#20242B] transition-colors hover:border-[#176B4D]/40 hover:bg-[#176B4D]/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#176B4D] focus-visible:ring-offset-1"

export function OfferShare({
  merchantSlug,
  merchantName,
  offer,
}: {
  merchantSlug: string
  merchantName: string
  offer: PublicMerchantOffer
}) {
  const headingId = useId()
  const [origin, setOrigin] = useState<string | null>(null)
  const [copyState, setCopyState] = useState<CopyState>("idle")
  const [manualUrl, setManualUrl] = useState<string | null>(null)
  const manualInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  useEffect(() => {
    if (manualUrl) manualInputRef.current?.select()
  }, [manualUrl])

  const text = offerShareText(merchantName, offer)
  const urlFor = (channel: ShareChannel) =>
    offerShareUrl(origin ?? window.location.origin, merchantSlug, offer.id, channel)

  const whatsappHref = origin
    ? `https://wa.me/?text=${encodeURIComponent(`${text} ${urlFor("whatsapp")}`)}`
    : undefined

  const copyLink = async () => {
    const url = urlFor("copy")
    try {
      await navigator.clipboard.writeText(url)
      setCopyState("copied")
      setManualUrl(null)
      trackOfferShare("copy", merchantSlug, offer.id, "completed")
      window.setTimeout(() => setCopyState("idle"), 2500)
    } catch {
      setCopyState("failed")
      setManualUrl(url)
      trackOfferShare("copy", merchantSlug, offer.id, "failed")
    }
  }

  const share = async () => {
    if (typeof navigator.share !== "function") {
      await copyLink()
      return
    }
    try {
      await navigator.share({ title: `${offerHeadline(merchantName, offer)} | EatinOut`, text, url: urlFor("native") })
      trackOfferShare("native", merchantSlug, offer.id, "completed")
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === "AbortError"
      trackOfferShare("native", merchantSlug, offer.id, cancelled ? "cancelled" : "failed")
    }
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 border-t border-gray-100 pt-3">
      <h4 id={headingId} className="text-sm font-semibold text-[#20242B]">
        Fancy this with a friend?
      </h4>
      <div className="flex gap-2">
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackOfferShare("whatsapp", merchantSlug, offer.id, "completed")}
          className={actionClass}
        >
          <MessageCircle className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
          WhatsApp
          <span className="sr-only">(opens in a new tab)</span>
        </a>
        <button type="button" onClick={share} className={actionClass}>
          {copyState === "copied" ? (
            <Check className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
          ) : (
            <Share2 className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
          )}
          {copyState === "copied" ? "Link copied" : "Share"}
        </button>
      </div>
      <p aria-live="polite" className="sr-only">
        {copyState === "copied" ? "Offer link copied to clipboard." : ""}
      </p>
      {copyState === "failed" && manualUrl && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${headingId}-url`} className="text-xs font-medium text-gray-700">
            {"We couldn't copy automatically. Copy this link instead:"}
          </label>
          <input
            ref={manualInputRef}
            id={`${headingId}-url`}
            readOnly
            value={manualUrl}
            onFocus={(event) => event.currentTarget.select()}
            className="min-h-10 w-full rounded-md border border-gray-300 bg-white px-2 text-sm text-[#20242B]"
          />
        </div>
      )}
    </section>
  )
}
