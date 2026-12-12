"use client"

import Image from "next/image"
import { PREVIEW_BRAND_ROSTER } from "@/components/homepage/brand-roster"

/**
 * Mirrors `showsPreviewRoster()` on the client: Vercel inlines `NEXT_PUBLIC_VERCEL_ENV` at build time,
 * so planned-brand artwork stays out of Production without any extra request.
 */
const SHOW_FULL_ROSTER = process.env.NEXT_PUBLIC_VERCEL_ENV !== "production"
const BRANDS = SHOW_FULL_ROSTER ? PREVIEW_BRAND_ROSTER : PREVIEW_BRAND_ROSTER.filter((brand) => !brand.comingSoon)

/** Alternate entries feed the two rows, so neither row shares a brand with the other. */
const TOP_ROW = BRANDS.filter((_, index) => index % 2 === 0)
const BOTTOM_ROW = BRANDS.filter((_, index) => index % 2 === 1)

/**
 * A row needs enough unique tiles to be wider than the visible strip (max 768px) for one copy to fill it
 * without a brand appearing twice on screen. The short live-only Production row is repeated to fill the strip.
 */
const MIN_UNIQUE_TILES = 8

type Brand = (typeof BRANDS)[number]

function LogoTile({ brand }: { brand: Brand }) {
  return (
    <li className="flex h-16 w-28 shrink-0 items-center justify-center rounded-md border border-[#E4E6E3] bg-[#FFFFFF] p-2 sm:h-[4.5rem] sm:w-36 sm:p-2.5">
      <img
        src={brand.logoUrl || "/placeholder.svg"}
        alt=""
        width={124}
        height={52}
        decoding="async"
        draggable={false}
        className="h-full w-full rounded-sm object-contain"
      />
    </li>
  )
}

function LogoRow({ brands, direction }: { brands: Brand[]; direction: "forward" | "reverse" }) {
  const repeats = brands.length >= MIN_UNIQUE_TILES ? 1 : Math.ceil(MIN_UNIQUE_TILES / Math.max(brands.length, 1))
  const half = Array.from({ length: repeats }, () => brands).flat()
  return (
    <div className="eio-loader-row overflow-hidden">
      <ul className="eio-loader-track flex w-max" data-direction={direction}>
        {[...half, ...half].map((brand, index) => (
          <LogoTile key={`${brand.id}-${index}`} brand={brand} />
        ))}
      </ul>
    </div>
  )
}

export function RestaurantsLoader() {
  const hasBrands = TOP_ROW.length > 0 && BOTTOM_ROW.length > 0

  return (
    <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-[#F5F5F3] px-5 py-10">
      <div className="flex w-full max-w-xl flex-col items-center">
        <Image
          src="/eatinout-logo.webp"
          alt="EatinOut"
          width={200}
          height={50}
          className="h-9 w-auto sm:h-10"
          priority
        />

        <div className="mt-8 flex flex-col items-center text-center" role="status" aria-live="polite">
          <h2 className="text-balance font-sans text-2xl font-bold leading-tight tracking-tight text-[#20242B] sm:text-3xl">
            Big names. Smaller bills.
          </h2>
          <p className="mt-2 text-pretty text-sm leading-relaxed text-[#5B616B] sm:text-base">
            Finding your next restaurant saving...
          </p>
        </div>

        <div className="mt-6 h-1 w-40 overflow-hidden rounded-full bg-[#E4E6E3]" aria-hidden="true">
          <div className="eio-loader-bar h-full w-1/3 rounded-full bg-[#176B4D]" />
        </div>
      </div>

      {hasBrands && (
        <div className="eio-loader-logos mt-10 flex w-full max-w-3xl flex-col gap-3" aria-hidden="true">
          <LogoRow brands={TOP_ROW} direction="forward" />
          <LogoRow brands={BOTTOM_ROW} direction="reverse" />
        </div>
      )}

      <style jsx>{`
        .eio-loader-logos {
          -webkit-mask-image: linear-gradient(to right, transparent, #000 10%, #000 90%, transparent);
          mask-image: linear-gradient(to right, transparent, #000 10%, #000 90%, transparent);
        }
        /* Spacing lives on each tile (not flex gap) so the two copies are identical widths and the -50% loop is seamless. */
        .eio-loader-logos :global(.eio-loader-track > li) {
          margin-right: 0.75rem;
        }
        .eio-loader-logos :global(.eio-loader-track) {
          animation: eio-loader-marquee 48s linear infinite;
          will-change: transform;
        }
        .eio-loader-logos :global(.eio-loader-track[data-direction="reverse"]) {
          animation-direction: reverse;
        }
        @keyframes eio-loader-marquee {
          from {
            transform: translateX(0);
          }
          to {
            transform: translateX(-50%);
          }
        }
        .eio-loader-bar {
          animation: eio-loader-bar 1.4s ease-in-out infinite;
        }
        @keyframes eio-loader-bar {
          0% {
            transform: translateX(-100%);
          }
          100% {
            transform: translateX(300%);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .eio-loader-logos :global(.eio-loader-track),
          .eio-loader-bar {
            animation: none;
          }
          .eio-loader-logos {
            -webkit-mask-image: none;
            mask-image: none;
          }
          .eio-loader-logos :global(.eio-loader-row) {
            display: flex;
            justify-content: center;
          }
          .eio-loader-logos :global(.eio-loader-track) {
            width: auto;
          }
          .eio-loader-logos :global(.eio-loader-track > li:last-child) {
            margin-right: 0;
          }
          .eio-loader-logos :global(.eio-loader-track > li:nth-child(n + 4)) {
            display: none;
          }
          .eio-loader-bar {
            transform: none;
            width: 100%;
            opacity: 0.6;
          }
        }
        @media (prefers-reduced-motion: reduce) and (max-width: 639px) {
          .eio-loader-logos :global(.eio-loader-track > li:nth-child(3)) {
            margin-right: 0;
          }
        }
        @media (prefers-reduced-motion: reduce) and (min-width: 640px) {
          .eio-loader-logos :global(.eio-loader-track > li:nth-child(-n + 5)) {
            display: flex;
          }
          .eio-loader-logos :global(.eio-loader-track > li:nth-child(5)) {
            margin-right: 0;
          }
        }
      `}</style>
    </div>
  )
}
