"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react"
import { MerchantLogoMark } from "@/components/national/merchant-logo-mark"

export type FeaturedSlide = {
  merchantName: string
  merchantSlug: string
  logoUrl: string | null
  imageUrl: string
  href: string
  headline: string
  detail: string | null
}

export function FeaturedSavings({ slides }: { slides: FeaturedSlide[] }) {
  const listRef = useRef<HTMLUListElement>(null)
  const [active, setActive] = useState(0)

  useEffect(() => {
    const list = listRef.current
    if (!list || slides.length < 2) return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(Number((entry.target as HTMLElement).dataset.index))
        }
      },
      { root: list, threshold: 0.6 },
    )
    Array.from(list.children).forEach((child) => observer.observe(child))
    return () => observer.disconnect()
  }, [slides.length])

  function goTo(index: number) {
    const list = listRef.current
    const target = list?.children[Math.max(0, Math.min(slides.length - 1, index))] as HTMLElement | undefined
    if (!list || !target) return
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    list.scrollTo({ left: target.offsetLeft, behavior: reduce ? "auto" : "smooth" })
  }

  if (slides.length === 0) return null
  const multiple = slides.length > 1

  return (
    <section aria-labelledby="featured-heading" data-home-section="featured_savings" className="bg-[var(--eo-white)] py-10 md:py-14">
      <div className="mx-auto max-w-[1200px] px-4 md:px-6 lg:px-8">
        <div className="eo-reveal flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--eo-red)]">Featured savings</p>
            <h2 id="featured-heading" className="mt-1 text-balance text-3xl font-black tracking-tight text-[var(--eo-ink)] md:text-4xl">
              Standout deals, free to use
            </h2>
          </div>
          {multiple && (
            <div className="hidden shrink-0 gap-2 md:flex">
              <button
                type="button"
                onClick={() => goTo(active - 1)}
                disabled={active === 0}
                aria-label="Previous offer"
                className="eo-btn flex h-11 w-11 items-center justify-center rounded-full border border-[var(--eo-line)] text-[var(--eo-ink)] hover:border-[var(--eo-ink)] disabled:opacity-40"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => goTo(active + 1)}
                disabled={active === slides.length - 1}
                aria-label="Next offer"
                className="eo-btn flex h-11 w-11 items-center justify-center rounded-full border border-[var(--eo-line)] text-[var(--eo-ink)] hover:border-[var(--eo-ink)] disabled:opacity-40"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        <ul
          ref={listRef}
          aria-label="Featured national offers"
          className="eo-scroller relative mt-6 flex snap-x snap-mandatory gap-4 overflow-x-auto"
        >
          {slides.map((slide, i) => (
            <li
              key={slide.href}
              data-index={i}
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${slides.length}`}
              className="w-full shrink-0 snap-start"
            >
              <article className="grid overflow-hidden rounded-2xl bg-[var(--eo-red)] md:grid-cols-[1.15fr_1fr]">
                <div className="relative aspect-[16/9] md:aspect-auto md:min-h-[340px]">
                  <img
                    src={slide.imageUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    width={800}
                    height={450}
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                </div>
                <div className="flex flex-col justify-center gap-4 p-6 md:p-10">
                  <div className="flex items-center gap-3">
                    <MerchantLogoMark name={slide.merchantName} src={slide.logoUrl} sizes="48px" className="h-12 w-12 rounded-xl" />
                    <p className="text-base font-bold text-[var(--eo-white)]">{slide.merchantName}</p>
                  </div>
                  <h3 className="text-balance text-4xl font-black uppercase leading-[0.95] tracking-tight text-[var(--eo-white)] md:text-6xl">
                    {slide.headline}
                  </h3>
                  {slide.detail && (
                    <p className="line-clamp-2 text-base font-medium leading-relaxed text-[var(--eo-white-90)]">{slide.detail}</p>
                  )}
                  <Link
                    href={slide.href}
                    data-merchant-slug={slide.merchantSlug}
                    className="eo-btn mt-1 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-[var(--eo-ink)] px-7 text-base font-bold text-[var(--eo-white)] hover:bg-[var(--eo-ink-85)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--eo-white)] sm:w-auto sm:self-start"
                  >
                    View offer<span className="sr-only"> from {slide.merchantName}</span>
                    <ArrowRight className="eo-arrow h-5 w-5" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            </li>
          ))}
        </ul>

        {multiple && (
          <div className="mt-4 flex items-center justify-center gap-1">
            {slides.map((slide, i) => (
              <button
                key={slide.href}
                type="button"
                onClick={() => goTo(i)}
                aria-label={`Show offer ${i + 1} of ${slides.length}`}
                aria-current={i === active ? "true" : undefined}
                className="flex h-11 w-8 items-center justify-center"
              >
                <span
                  className={`h-1.5 rounded-full transition-all duration-300 ${
                    i === active ? "w-6 bg-[var(--eo-red)]" : "w-1.5 bg-[var(--eo-line)]"
                  }`}
                />
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
