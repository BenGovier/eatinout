"use client"

import Image from "next/image"
import { PREVIEW_BRAND_ROSTER } from "@/components/homepage/brand-roster"

/**
 * Only live catalogue brands are shown. Planned ("coming soon") artwork is gated by a server-only
 * env check, which this client component cannot read, so it is excluded everywhere.
 */
const LIVE_BRANDS = PREVIEW_BRAND_ROSTER.filter((brand) => !brand.comingSoon)
const TOP_ROW = LIVE_BRANDS.filter((_, index) => index % 2 === 0)
const BOTTOM_ROW = LIVE_BRANDS.filter((_, index) => index % 2 === 1)

/** Each half of a track repeats its brands enough to span wide screens, so the -50% loop is seamless. */
const REPEATS_PER_HALF = 4

type Brand = (typeof LIVE_BRANDS)[number]

function LogoTile({ brand, repeat }: { brand: Brand; repeat: boolean }) {
  return (
    <li
      data-repeat={repeat ? "true" : undefined}
      className="flex h-12 w-24 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#E4E6E3] bg-[#FFFFFF] sm:h-14 sm:w-28"
      style={brand.tileColor ? { backgroundColor: brand.tileColor, borderColor: brand.tileColor } : undefined}
    >
      <img
        src={brand.logoUrl || "/placeholder.svg"}
        alt=""
        width={112}
        height={56}
        decoding="async"
        draggable={false}
        className={brand.tileColor ? "h-full w-full object-contain p-1" : "h-full w-full object-contain p-1.5"}
      />
    </li>
  )
}

function LogoRow({ brands, direction }: { brands: Brand[]; direction: "forward" | "reverse" }) {
  const half = Array.from({ length: REPEATS_PER_HALF }, () => brands).flat()
  return (
    <div className="eio-loader-row overflow-hidden">
      <ul className="eio-loader-track flex w-max gap-3" data-direction={direction}>
        {[...half, ...half].map((brand, index) => (
          <LogoTile key={`${brand.id}-${index}`} brand={brand} repeat={index >= brands.length} />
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
          -webkit-mask-image: linear-gradient(to right, transparent, #000 12%, #000 88%, transparent);
          mask-image: linear-gradient(to right, transparent, #000 12%, #000 88%, transparent);
        }
        .eio-loader-logos :global(.eio-loader-track) {
          animation: eio-loader-marquee 38s linear infinite;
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
          .eio-loader-logos :global([data-repeat="true"]) {
            display: none;
          }
          .eio-loader-bar {
            transform: none;
            width: 100%;
            opacity: 0.6;
          }
        }
      `}</style>
    </div>
  )
}
