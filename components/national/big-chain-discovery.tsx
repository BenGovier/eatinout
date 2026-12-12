"use client"

import { useDeferredValue, useId, useMemo, useState } from "react"
import useSWR from "swr"
import { Search, SlidersHorizontal, Tag, X } from "lucide-react"
import { BigBrandMerchantCard } from "@/components/national/big-brand-merchant-card"
import { FreeDealMarker } from "@/components/national/big-brand-offer-card"
import { GROUP_LABELS } from "@/lib/national/classification/taxonomy"
import {
  categoryFacets,
  filterDiscovery,
  hasActiveFilters,
  type DiscoveryMerchant,
  type MerchantMatch,
} from "@/lib/national/discovery"
import type { PublicMerchantSummary } from "@/lib/national/merchants"

const GRID_IMAGE_SIZES = "(max-width: 640px) 100vw, (max-width: 1024px) 33vw, 280px"

async function fetchCatalogue(url: string): Promise<DiscoveryMerchant[]> {
  const res = await fetch(url)
  if (!res.ok) throw new Error("unavailable")
  const body = (await res.json()) as { merchants?: DiscoveryMerchant[] }
  return Array.isArray(body.merchants) ? body.merchants : []
}

function toSummary({ merchant, offers }: MerchantMatch): PublicMerchantSummary {
  return {
    id: merchant.id,
    name: merchant.name,
    slug: merchant.slug,
    logo_url: merchant.logo_url,
    main_image_url: merchant.main_image_url,
    live_offer_count: offers.length,
    headline_offers: offers.slice(0, 2).map(({ id, title, deal_label }) => ({ id, title, deal_label })),
  }
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`
}

function Notice({ message, children }: { message: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#DC3545]/10">
          <Tag className="h-5 w-5 text-[#DC3545]" aria-hidden="true" />
        </div>
        <p className="text-sm font-semibold text-gray-900">{message}</p>
      </div>
      {children}
    </div>
  )
}

function LoadingGrid() {
  return (
    <ul aria-hidden="true" className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className={`flex flex-col overflow-hidden rounded-2xl border border-gray-100 bg-white ${i > 0 ? "hidden sm:flex" : ""}`}>
          <div className="aspect-[16/9] w-full animate-pulse bg-gray-100" />
          <div className="flex flex-col gap-2 p-3 pt-8">
            <div className="h-4 w-1/2 animate-pulse rounded bg-gray-100" />
            <div className="h-9 w-full animate-pulse rounded-lg bg-gray-100" />
            <div className="h-9 w-full animate-pulse rounded-lg bg-gray-100" />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function BigChainDiscovery() {
  const { data, error, isLoading } = useSWR("/api/big-brands/discovery", fetchCatalogue, {
    revalidateOnFocus: false,
  })
  const [query, setQuery] = useState("")
  const [categories, setCategories] = useState<string[]>([])
  const [showFilters, setShowFilters] = useState(false)
  const deferredQuery = useDeferredValue(query)
  const filterPanelId = useId()
  const resultsId = useId()

  const merchants = data ?? []
  const filters = useMemo(() => ({ query: deferredQuery, categories }), [deferredQuery, categories])
  const result = useMemo(() => filterDiscovery(merchants, filters), [merchants, filters])
  const facets = useMemo(() => categoryFacets(merchants, filters), [merchants, filters])
  const active = hasActiveFilters(filters)
  const selectedCount = categories.length

  const toggle = (key: string) =>
    setCategories((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  const clearAll = () => {
    setQuery("")
    setCategories([])
  }

  const selectedFacets = facets.flatMap((section) => section.facets.filter((facet) => facet.selected))

  return (
    <section aria-labelledby="big-chain-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="big-chain-heading" className="text-lg font-extrabold leading-tight text-gray-900">
          Big chain offers
        </h2>
        <FreeDealMarker />
      </div>

      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[#DC3545]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search brands, offers or categories"
            aria-label="Search big chain offers"
            aria-controls={resultsId}
            className="h-11 w-full rounded-full border border-gray-200 bg-white pl-11 pr-10 text-base text-gray-900 shadow-sm placeholder:text-gray-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC3545] [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-gray-500 hover:text-gray-800"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowFilters((v) => !v)}
          aria-expanded={showFilters}
          aria-controls={filterPanelId}
          className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors ${
            showFilters || selectedCount > 0
              ? "border-[#DC3545] bg-[#DC3545] text-white"
              : "border-gray-200 bg-white text-gray-800 hover:border-[#DC3545]"
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          Filters
          {selectedCount > 0 && (
            <span className="rounded-full bg-white px-1.5 text-xs font-bold text-[#DC3545]">{selectedCount}</span>
          )}
        </button>
      </div>

      {showFilters && (
        <div id={filterPanelId} className="flex flex-col gap-4 rounded-2xl border border-gray-100 bg-white p-3 shadow-sm">
          {facets.length === 0 ? (
            <p className="text-sm text-gray-600">No categories match your search.</p>
          ) : (
            facets.map((section) => (
              <fieldset key={section.group} className="flex min-w-0 flex-col gap-2">
                <legend className="mb-2 text-xs font-bold uppercase tracking-wide text-gray-600">
                  {GROUP_LABELS[section.group]}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {section.facets.map((facet) => (
                    <button
                      key={facet.key}
                      type="button"
                      onClick={() => toggle(facet.key)}
                      aria-pressed={facet.selected}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors ${
                        facet.selected
                          ? "border-[#DC3545] bg-[#DC3545] text-white"
                          : "border-gray-200 bg-white text-gray-800 hover:border-[#DC3545]"
                      }`}
                    >
                      {facet.name}
                      <span className={`text-xs ${facet.selected ? "text-white/80" : "text-gray-500"}`}>
                        <span className="sr-only">, </span>
                        {facet.count}
                        <span className="sr-only"> {facet.count === 1 ? "offer" : "offers"}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </fieldset>
            ))
          )}
        </div>
      )}

      {!showFilters && selectedFacets.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Selected categories">
          {selectedFacets.map((facet) => (
            <li key={facet.key}>
              <button
                type="button"
                onClick={() => toggle(facet.key)}
                className="inline-flex min-h-8 items-center gap-1 rounded-full bg-[#DC3545]/10 px-3 text-sm font-semibold text-[#a71d2a]"
                aria-label={`Remove ${facet.name} filter`}
              >
                {facet.name}
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {data && (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-gray-600" aria-live="polite">
            {active
              ? `${plural(result.offerCount, "offer", "offers")} from ${plural(result.merchantCount, "brand", "brands")}`
              : `${plural(result.offerCount, "free offer", "free offers")} from ${plural(result.merchantCount, "brand", "brands")}`}
          </p>
          {active && (
            <button
              type="button"
              onClick={clearAll}
              className="min-h-9 shrink-0 rounded-full px-2 text-sm font-semibold text-[#DC3545] hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      <div id={resultsId} aria-busy={isLoading}>
        {isLoading && <LoadingGrid />}
        {error && !data && <Notice message="Big chain offers are unavailable right now. Please check back soon." />}
        {data && merchants.length === 0 && <Notice message="Big chain offers are on their way." />}
        {data && merchants.length > 0 && result.matches.length === 0 && (
          <Notice message="No offers match these filters.">
            <button
              type="button"
              onClick={clearAll}
              className="min-h-10 rounded-full bg-[#DC3545] px-4 text-sm font-bold text-white hover:bg-[#c82333]"
            >
              Clear filters
            </button>
          </Notice>
        )}
        {result.matches.length > 0 && (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {result.matches.map((match) => (
              <li
                key={match.merchant.id}
                className="flex min-w-0 overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm"
              >
                <BigBrandMerchantCard merchant={toSummary(match)} matching={active} imageSizes={GRID_IMAGE_SIZES} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
