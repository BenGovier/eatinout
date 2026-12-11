import { LogoShowcaseMotion } from "@/components/homepage/logo-showcase-motion"

/** `tileColor` is for full-bleed square logos: the tile takes the artwork's background so it fills edge to edge. */
export type ShowcaseBrand = { id: string; name: string; logoUrl: string; comingSoon?: boolean; tileColor?: string }

/** Below this many brands the rows cannot overflow, so they render static instead of repeating logos. */
const MIN_ANIMATED = 4
/**
 * Each row's loop segment must be wider than the widest showcase (1440px at 112px tiles plus gaps),
 * otherwise the seam shows. Rows shorter than this repeat their own brands within the segment.
 */
const MIN_SEGMENT_ITEMS = 12

type Slot = { key: string; brand: ShowcaseBrand }

function fillSegment(brands: ShowcaseBrand[]): Slot[] {
  const slots: Slot[] = []
  for (let pass = 0; slots.length < MIN_SEGMENT_ITEMS || pass === 0; pass++) {
    for (const brand of brands) slots.push({ key: `${brand.id}-${pass}`, brand })
  }
  return slots
}

function rotate<T>(items: T[], by: number): T[] {
  return [...items.slice(by), ...items.slice(0, by)]
}

/**
 * Alternate brands go to each row, so the rows hold different brands and the same logo never stacks.
 * Very small rosters share one list, offset by half.
 */
function splitRows(brands: ShowcaseBrand[]): [ShowcaseBrand[], ShowcaseBrand[]] {
  if (brands.length >= 8) {
    return [brands.filter((_, i) => i % 2 === 0), brands.filter((_, i) => i % 2 === 1)]
  }
  return [brands, rotate(brands, Math.ceil(brands.length / 2))]
}

function LogoGroup({ slots, duplicate = false, labelled = false }: { slots: Slot[]; duplicate?: boolean; labelled?: boolean }) {
  const seen = new Set<string>()
  return (
    <ul className="eo-logo-group" data-duplicate={duplicate ? "true" : undefined} aria-hidden={duplicate || !labelled ? true : undefined}>
      {slots.map(({ key, brand }) => {
        const announce = labelled && !duplicate && !seen.has(brand.id)
        seen.add(brand.id)
        return (
          <li
            key={key}
            className="eo-logo-tile"
            data-fill={brand.tileColor ? "true" : undefined}
            style={brand.tileColor ? ({ "--eo-tile-bg": brand.tileColor } as React.CSSProperties) : undefined}
          >
            <img
              src={brand.logoUrl}
              alt={announce ? brand.name : ""}
              width={112}
              height={76}
              loading="eager"
              decoding="async"
              draggable={false}
            />
          </li>
        )
      })}
    </ul>
  )
}

export function LogoShowcase({ brands, brandNames }: { brands: ShowcaseBrand[]; brandNames: string[] }) {
  if (brands.length === 0) {
    if (brandNames.length === 0) return null
    return <p className="eo-logo-fallback">{`Offers from ${brandNames.join(", ")}.`}</p>
  }

  if (brands.length < MIN_ANIMATED) {
    return (
      <div className="eo-logos" data-static="true">
        <div className="eo-logo-row">
          <LogoGroup slots={brands.map((brand) => ({ key: brand.id, brand }))} labelled />
        </div>
      </div>
    )
  }

  const [topBrands, bottomBrands] = splitRows(brands)
  const distinctRows = brands.length >= 8
  const top = fillSegment(topBrands)
  const bottom = fillSegment(bottomBrands)

  return (
    <LogoShowcaseMotion label="Restaurant brands on EatinOut">
      <div className="eo-logo-row eo-scroller" data-direction="forward">
        <div className="eo-logo-track">
          <LogoGroup slots={top} labelled />
          <LogoGroup slots={top} duplicate />
        </div>
      </div>
      <div className="eo-logo-row eo-scroller" data-direction="reverse" aria-hidden={distinctRows ? undefined : true}>
        <div className="eo-logo-track">
          <LogoGroup slots={bottom} labelled={distinctRows} />
          <LogoGroup slots={bottom} duplicate />
        </div>
      </div>
    </LogoShowcaseMotion>
  )
}
