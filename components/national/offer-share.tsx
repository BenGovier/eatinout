"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Check, Link2, MessageCircle, Share2, X } from "lucide-react"
import type { PublicMerchantOffer } from "@/lib/national/merchants"
import { offerHeadline, offerShareText, offerShareUrl, type ShareChannel } from "@/lib/national/offer-share"
import { trackOfferShare } from "@/lib/national/track-client"

type CopyState = "idle" | "copied" | "failed"

const optionClass =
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
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const [canNativeShare, setCanNativeShare] = useState(false)
  const [copyState, setCopyState] = useState<CopyState>("idle")
  const [manualUrl, setManualUrl] = useState<string | null>(null)
  const manualInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function")
  }, [])

  useEffect(() => {
    if (manualUrl) manualInputRef.current?.select()
  }, [manualUrl])

  const urlFor = (channel: ShareChannel) => offerShareUrl(window.location.origin, merchantSlug, offer.id, channel)
  const text = offerShareText(merchantName, offer)

  const shareNatively = async () => {
    try {
      await navigator.share({ title: `${offerHeadline(merchantName, offer)} | EatinOut`, text, url: urlFor("native") })
      trackOfferShare("native", merchantSlug, offer.id, "completed")
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === "AbortError"
      trackOfferShare("native", merchantSlug, offer.id, cancelled ? "cancelled" : "failed")
    }
  }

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

  const whatsappHref = open ? `https://wa.me/?text=${encodeURIComponent(`${text} ${urlFor("whatsapp")}`)}` : undefined

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-[#20242B]/20 bg-white px-4 text-sm font-semibold text-[#20242B] transition-colors hover:border-[#20242B]/40 hover:bg-[#F5F5F3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#20242B] focus-visible:ring-offset-2"
      >
        {open ? (
          <X className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
        ) : (
          <Share2 className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
        )}
        {open ? "Close sharing" : "Share with someone"}
      </button>

      {open && (
      <div
        id={panelId}
        className="flex flex-col gap-2 rounded-md border border-[#20242B]/10 bg-[#F5F5F3] p-2.5"
      >
        <p className="px-0.5 text-xs font-medium text-gray-600">{`Send this ${merchantName} offer to a friend. They can unlock it free.`}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          {canNativeShare && (
            <button type="button" onClick={shareNatively} className={optionClass}>
              <Share2 className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
              Share via…
            </button>
          )}
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackOfferShare("whatsapp", merchantSlug, offer.id, "completed")}
            className={optionClass}
          >
            <MessageCircle className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
            WhatsApp
            <span className="sr-only">(opens in a new tab)</span>
          </a>
          <button type="button" onClick={copyLink} className={optionClass}>
            {copyState === "copied" ? (
              <Check className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
            ) : (
              <Link2 className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
            )}
            {copyState === "copied" ? "Link copied" : "Copy link"}
          </button>
        </div>
        <p aria-live="polite" className="sr-only">
          {copyState === "copied" ? "Offer link copied to clipboard." : ""}
        </p>
        {copyState === "failed" && manualUrl && (
          <div className="flex flex-col gap-1">
            <label htmlFor={`${panelId}-url`} className="px-0.5 text-xs font-medium text-gray-700">
              {"We couldn't copy automatically. Copy this link instead:"}
            </label>
            <input
              ref={manualInputRef}
              id={`${panelId}-url`}
              readOnly
              value={manualUrl}
              onFocus={(event) => event.currentTarget.select()}
              className="min-h-10 w-full rounded-md border border-gray-300 bg-white px-2 text-sm text-[#20242B]"
            />
          </div>
        )}
      </div>
      )}
    </div>
  )
}
