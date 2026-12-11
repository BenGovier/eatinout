import { LogoShowcaseMotion } from "@/components/homepage/logo-showcase-motion"

export type ShowcaseBrand = { id: string; name: string; logoUrl: string }

/** Below this many brands the rows cannot overflow, so they render static instead of repeating logos. */
const MIN_ANIMATED = 4
/** Mobile tile plus gap, used only for the server-rendered duration before the client measures the real width. */
const MOBILE_TILE_PITCH = 115
const SPEED_PX_PER_SECOND = 30

function LogoGroup({ brands, duplicate = false, labelled = false }: { brands: ShowcaseBrand[]; duplicate?: boolean; labelled?: boolean }) {
  return (
    <ul
      className={`eo-logo-group${duplicate ? " eo-logo-duplicate" : ""}`}
      aria-hidden={duplicate || !labelled ? true : undefined}
      aria-label={labelled && !duplicate ? "Restaurant brands with offers on EatinOut" : undefined}
    >
      {brands.map((brand) => (
        <li key={brand.id} className="eo-logo-tile">
          <img src={brand.logoUrl} alt={duplicate || !labelled ? "" : brand.name} width={120} height={62} decoding="async" />
        </li>
      ))}
    </ul>
  )
}

function rotate<T>(items: T[], by: number): T[] {
  return [...items.slice(by), ...items.slice(0, by)]
}

/**
 * Standalone brand identities, independent of any single offer. The roster is every approved brand
 * with a live offer, so new merchants appear automatically; duplicates exist only to close the loop.
 */
export function LogoShowcase({ brands, brandNames }: { brands: ShowcaseBrand[]; brandNames: string[] }) {
  if (brands.length === 0) {
    if (brandNames.length === 0) return null
    return <p className="eo-logo-fallback">{`Offers from ${brandNames.join(", ")}.`}</p>
  }

  const isStatic = brands.length < MIN_ANIMATED
  const secondRow = rotate(brands, Math.floor(brands.length / 2))
  const initialDuration = Math.round((brands.length * MOBILE_TILE_PITCH) / SPEED_PX_PER_SECOND)

  return (
    <LogoShowcaseMotion isStatic={isStatic} initialDuration={initialDuration} speed={SPEED_PX_PER_SECOND}>
      <div className="eo-logo-row eo-scroller">
        <div className="eo-logo-track">
          <LogoGroup brands={brands} labelled />
          {!isStatic && <LogoGroup brands={brands} duplicate />}
        </div>
      </div>
      {!isStatic && (
        <div className="eo-logo-row eo-logo-row-reverse eo-scroller" aria-hidden="true">
          <div className="eo-logo-track">
            <LogoGroup brands={secondRow} />
            <LogoGroup brands={secondRow} duplicate />
          </div>
        </div>
      )}
    </LogoShowcaseMotion>
  )
}
