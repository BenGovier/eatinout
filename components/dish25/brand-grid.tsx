"use client"

import Link from "next/link"
import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { merchantHref } from "@/components/dish25/campaign"
import type { Dish25Brand } from "@/components/dish25/national-selection"

const INITIAL_PHONE_COUNT = 8

export function BrandGrid({ brands }: { brands: Dish25Brand[] }) {
  const [expanded, setExpanded] = useState(false)
  const collapsible = brands.length > INITIAL_PHONE_COUNT

  return (
    <>
      <ul id="d25-brand-grid" className="d25-brands" data-expanded={expanded ? "true" : "false"} aria-label="Big chain brands with offers">
        {brands.map((brand, index) => (
          <li key={brand.id} data-extra={index >= INITIAL_PHONE_COUNT ? "true" : undefined}>
            <Link href={merchantHref(brand.slug)} className="d25-brand" data-merchant-slug={brand.slug}>
              <img
                src={brand.logoUrl}
                alt={brand.name}
                width={160}
                height={160}
                loading={index < 8 ? "eager" : "lazy"}
                decoding="async"
              />
            </Link>
          </li>
        ))}
      </ul>
      {collapsible && (
        <button
          type="button"
          className="d25-showall"
          aria-expanded={expanded}
          aria-controls="d25-brand-grid"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Show fewer brands" : "Show all brands"}
          <ChevronDown className="h-4 w-4" aria-hidden="true" data-flipped={expanded ? "true" : undefined} />
        </button>
      )}
    </>
  )
}
