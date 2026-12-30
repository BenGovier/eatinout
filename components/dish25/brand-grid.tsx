import Link from "next/link"
import { merchantHref } from "@/components/dish25/campaign"
import type { Dish25Brand } from "@/components/dish25/national-selection"

export function BrandGrid({ brands }: { brands: Dish25Brand[] }) {
  return (
    <ul className="d25-brands" aria-label="Big chain brands with free offers">
      {brands.map((brand) => (
        <li key={brand.id}>
          <Link href={merchantHref(brand.slug)} className="d25-brand" data-merchant-slug={brand.slug}>
            <img
              src={brand.logoUrl}
              alt={brand.name}
              width={160}
              height={160}
              decoding="async"
              style={brand.logoScale !== 1 ? { transform: `scale(${brand.logoScale})` } : undefined}
            />
          </Link>
        </li>
      ))}
    </ul>
  )
}
