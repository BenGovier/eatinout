import { LogoShowcaseMotion } from "@/components/homepage/logo-showcase-motion"

export type ShowcaseBrand = { id: string; name: string; logoUrl: string }

/** Below this many brands the rows cannot overflow, so they render static instead of repeating logos. */
const MIN_ANIMATED = 4
/**
 * Each row's loop segment must be wider than the widest showcase (about 1600px at 110px tiles),
 * otherwise the seam shows. Rosters smaller than this repeat within the segment.
 */
const MIN_SEGMENT_ITEMS = 14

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
 * Distinct brands per row once the roster is big enough for both rows to loop on their own;
 * otherwise both rows share the roster, offset by half so the same logo never stacks.
 */
function splitRows(brands: ShowcaseBrand[]): [ShowcaseBrand[], ShowcaseBrand[]] {
  if (brands.length >= MIN_SEGMENT_ITEMS) {
    return [brands.filter((_, i) => i % 2 === 0), brands.filter((_, i) => i % 2 === 1)]
  }
  return [brands, rotate(brands, Math.ceil(brands.length / 2))]
}

function LogoGroup({ slots, duplicate = false, labelled = false }: { slots: Slot[]; duplicate?: boolean; labelled?: boolean }) {
  const seen = new Set<string>()
  return (
    <ul
      className="eo-logo-group"
      data-duplicate={duplicate ? "true" : undefined}
      aria-hidden={duplicate || !labelled ? true : undefined}
      aria-label={labelled && !duplicate ? "Restaurant brands with live offers on EatinOut" : undefined}
    >
      {slots.map(({ key, brand }) => {
        const announce = labelled && !duplicate && !seen.has(brand.id)
        seen.add(brand.id)
        return (
          <li key={key} className="eo-logo-tile">
            <img
              src={brand.logoUrl}
              alt={announce ? brand.name : ""}
              width={110}
              height={110}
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

/**
 * Standalone brand identities, independent of any single offer. The roster is every approved brand
 * with a live offer, so new merchants appear automatically and nothing upcoming is implied.
 */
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

  const [top, bottom] = splitRows(brands).map(fillSegment)

  return (
    <LogoShowcaseMotion>
      <div className="eo-logo-row eo-scroller" data-direction="forward">
        <div className="eo-logo-track">
          <LogoGroup slots={top} labelled />
          <LogoGroup slots={top} duplicate />
        </div>
      </div>
      <div className="eo-logo-row eo-scroller" data-direction="reverse" aria-hidden="true">
        <div className="eo-logo-track">
          <LogoGroup slots={bottom} />
          <LogoGroup slots={bottom} duplicate />
        </div>
      </div>
    </LogoShowcaseMotion>
  )
}
