"use client"

import { useEffect } from "react"
import { sharedChannelFrom } from "@/lib/national/offer-share"
import { trackSharedVisit } from "@/lib/national/track-client"

export function SharedVisitTracker({ merchantSlug, liveOfferIds }: { merchantSlug: string; liveOfferIds: string[] }) {
  const liveKey = liveOfferIds.join(",")

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const channel = sharedChannelFrom(params)
    const offerId = params.get("offer")
    if (!channel || !offerId) return
    trackSharedVisit(channel, merchantSlug, offerId, liveKey.split(",").includes(offerId))
  }, [merchantSlug, liveKey])

  return null
}
