"use client"

import { useEffect, useState } from "react"
import { Tag } from "lucide-react"
import { BigBrandMerchantCard } from "@/components/national/big-brand-merchant-card"
import type { PublicMerchantSummary } from "@/lib/national/merchants"

type LoadState =
  | { status: "loading" }
  | { status: "ready"; merchants: PublicMerchantSummary[] }
  | { status: "error" }

function NoticeCard({ message }: { message: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#DC3545]/10">
        <Tag className="h-5 w-5 text-[#DC3545]" aria-hidden="true" />
      </div>
      <p className="text-sm font-semibold text-gray-900">{message}</p>
    </div>
  )
}

const CARD_CLASS =
  "flex w-[82%] max-w-[320px] shrink-0 snap-start overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm"

function LoadingCards() {
  return (
    <ul aria-hidden="true" className="-mx-4 flex gap-3 overflow-hidden px-4 pb-2">
      {[0, 1].map((i) => (
        <li key={i} className={`${CARD_CLASS} flex-col`}>
          <div className="aspect-[16/9] w-full animate-pulse bg-gray-100" />
          <div className="flex flex-col gap-2 p-3 pt-8">
            <div className="h-4 w-1/2 animate-pulse rounded bg-gray-100" />
            <div className="h-9 w-full animate-pulse rounded-lg bg-gray-100" />
            <div className="h-9 w-full animate-pulse rounded-lg bg-gray-100" />
            <div className="h-9 w-full animate-pulse rounded-full bg-gray-100" />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function BigBrandsCarousel() {
  const [state, setState] = useState<LoadState>({ status: "loading" })

  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/big-brands", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("unavailable")
        const body = (await res.json()) as { merchants?: PublicMerchantSummary[] }
        setState({ status: "ready", merchants: Array.isArray(body.merchants) ? body.merchants : [] })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "error" })
      })
    return () => controller.abort()
  }, [])

  const merchants = state.status === "ready" ? state.merchants : []

  return (
    <section id="big-brands" aria-labelledby="big-brands-heading" aria-busy={state.status === "loading"} className="scroll-mt-24">
      <div className="mb-3">
        <h2 id="big-brands-heading" className="text-xl font-extrabold text-gray-900">
          Big Brands
        </h2>
        <p className="text-sm text-gray-600">Free account to claim. No subscription.</p>
      </div>

      {state.status === "loading" && <LoadingCards />}

      {state.status === "error" && <NoticeCard message="Big Brand deals are unavailable right now. Please check back soon." />}

      {state.status === "ready" && merchants.length === 0 && <NoticeCard message="Big Brand deals are on their way." />}

      {merchants.length > 0 && (
        <ul className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 scrollbar-hide">
          {merchants.map((merchant) => (
            <li key={merchant.id} className={CARD_CLASS}>
              <BigBrandMerchantCard merchant={merchant} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
