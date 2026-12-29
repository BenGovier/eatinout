"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Check, ChevronDown, Copy, Share2 } from "lucide-react"
import type { PublicMerchantOffer } from "@/lib/national/merchants"
import { offerHeadline, offerShareText, offerShareUrl, type ShareChannel } from "@/lib/national/offer-share"
import { trackOfferShare } from "@/lib/national/track-client"

type CopyState = "idle" | "copied" | "failed"

const actionClass =
  "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md border border-[#20242B]/15 bg-white px-3 text-sm font-semibold text-[#20242B] transition-colors hover:border-[#176B4D]/40 hover:bg-[#176B4D]/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#176B4D] focus-visible:ring-offset-1"

// WhatsApp brand green. White text on it is about 2:1 contrast, so the label and logo use charcoal (about 8:1).
const whatsappClass =
  "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md border border-[#25D366] bg-[#25D366] px-3 text-sm font-semibold text-[#20242B] transition-colors hover:border-[#1EBE5A] hover:bg-[#1EBE5A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#20242B] focus-visible:ring-offset-1"

// Official WhatsApp glyph (Simple Icons).
function WhatsAppLogo() {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
    </svg>
  )
}

export function OfferShare({
  merchantSlug,
  merchantName,
  offer,
  compact = false,
}: {
  merchantSlug: string
  merchantName: string
  offer: PublicMerchantOffer
  /** One "Share" button that reveals WhatsApp and copy link, used on one-tap link offers. */
  compact?: boolean
}) {
  const headingId = useId()
  const [expanded, setExpanded] = useState(false)
  const [canNativeShare, setCanNativeShare] = useState(false)
  const [origin, setOrigin] = useState<string | null>(null)
  const [copyState, setCopyState] = useState<CopyState>("idle")
  const [manualUrl, setManualUrl] = useState<string | null>(null)
  const manualInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setOrigin(window.location.origin)
    setCanNativeShare(typeof navigator.share === "function")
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

  const manualCopy = copyState === "failed" && manualUrl && (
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
  )

  if (compact) {
    const panelId = `${headingId}-panel`
    return (
      <div className="flex flex-col gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded((open) => !open)}
          className="flex min-h-9 w-full items-center justify-between text-sm font-medium text-gray-700 hover:text-[#20242B]"
        >
          <span className="flex items-center gap-2">
            <Share2 className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
            Share
          </span>
          <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
        </button>
        <div id={panelId} hidden={!expanded} className="flex flex-col gap-2">
          <div className="flex gap-2">
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => trackOfferShare("whatsapp", merchantSlug, offer.id, "completed")}
              className={whatsappClass}
            >
              <WhatsAppLogo />
              WhatsApp
              <span className="sr-only">(opens in a new tab)</span>
            </a>
            <button type="button" onClick={copyLink} className={actionClass}>
              {copyState === "copied" ? (
                <Check className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
              )}
              {copyState === "copied" ? "Link copied" : "Copy link"}
            </button>
            {canNativeShare && (
              <button type="button" onClick={share} className={actionClass}>
                <Share2 className="h-4 w-4 text-[#176B4D]" aria-hidden="true" />
                More
                <span className="sr-only">sharing options</span>
              </button>
            )}
          </div>
          <p aria-live="polite" className="sr-only">
            {copyState === "copied" ? "Offer link copied to clipboard." : ""}
          </p>
          {manualCopy}
        </div>
      </div>
    )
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
          className={whatsappClass}
        >
          <WhatsAppLogo />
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
