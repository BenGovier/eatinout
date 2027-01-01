"use client"

import Link from "next/link"
import useSWR from "swr"
import { MapPin } from "lucide-react"
import { CopyCode } from "@/components/dish25/copy-code"
import { PremiumButton } from "@/components/dish25/offer-provider"
import { DISH25_ROUTES, restaurantHref } from "@/components/dish25/campaign"
import type { Dish25Pricing } from "@/components/dish25/premium-pricing"

type ApiOffer = { id: string; title?: string | null; tags?: string[] | null }
type ApiRestaurant = {
  id: string
  slug?: string | null
  name?: string | null
  city?: string | null
  imageUrl?: string | null
  offers?: ApiOffer[] | null
}

type LocalCard = {
  id: string
  href: string
  name: string
  town: string | null
  imageUrl: string
  offer: string
  availability: string | null
}

const MAX_CARDS = 4
// The same public, CDN-cached listing the independent-offers page reads; it returns only active offers.
const SOURCE = "/api/restaurants/all?page=1&limit=12&browsePinSort=1"

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

export function formatDays(tags: string[] | null | undefined): string | null {
  if (!Array.isArray(tags)) return null
  const indexes = [
    ...new Set(tags.map((tag) => DAYS.indexOf(String(tag).trim().slice(0, 3).toLowerCase())).filter((i) => i >= 0)),
  ].sort((a, b) => a - b)
  if (indexes.length === 0) return null
  if (indexes.length === 7) return "Every day"

  const runs: number[][] = []
  for (const index of indexes) {
    const last = runs[runs.length - 1]
    if (last && index === last[last.length - 1] + 1) last.push(index)
    else runs.push([index])
  }
  return runs
    .map((run) =>
      run.length >= 3 ? `${DAY_LABELS[run[0]]}\u2013${DAY_LABELS[run[run.length - 1]]}` : run.map((i) => DAY_LABELS[i]).join(", "),
    )
    .join(", ")
}

function toCards(restaurants: ApiRestaurant[]): LocalCard[] {
  const cards: LocalCard[] = []
  for (const r of restaurants) {
    const offer = r.offers?.find((o) => typeof o.title === "string" && o.title.trim())
    const image = typeof r.imageUrl === "string" && r.imageUrl && !r.imageUrl.includes("placeholder") ? r.imageUrl : null
    if (!offer || !image || !r.name || !r.id) continue
    cards.push({
      id: r.id,
      href: restaurantHref({ id: r.id, slug: r.slug }),
      name: r.name.trim(),
      town: r.city?.trim() || null,
      imageUrl: image,
      offer: (offer.title as string).trim(),
      availability: formatDays(offer.tags),
    })
    if (cards.length === MAX_CARDS) break
  }
  return cards
}

async function fetchLocal(url: string): Promise<LocalCard[]> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Local offers request failed: ${response.status}`)
  const body = (await response.json()) as { success?: boolean; restaurants?: ApiRestaurant[] }
  if (!body.success || !Array.isArray(body.restaurants)) return []
  return toCards(body.restaurants)
}

export function LocalOffers({ pricing }: { pricing: Dish25Pricing | null }) {
  const { data, isLoading } = useSWR(SOURCE, fetchLocal, { revalidateOnFocus: false, shouldRetryOnError: false })

  return (
    <section className="d25-local" aria-labelledby="d25-local-title" data-home-section="dish25_local">
      <div className="d25-container">
        <h2 id="d25-local-title" className="d25-h2 d25-h2--stacked">
          Love eating local? <em>Unlock Premium.</em>
        </h2>
        <p className="d25-section-lede">Exclusive discounts at independent restaurants near you.</p>

        {isLoading && (
          <ul className="d25-local-grid" aria-hidden="true">
            {Array.from({ length: MAX_CARDS }, (_, i) => (
              <li key={i} className="d25-local-skeleton" />
            ))}
          </ul>
        )}

        {data && data.length > 0 && (
          <>
            <ul className="d25-local-grid" aria-label="Independent member offers">
              {data.map((card) => (
                <li key={card.id}>
                  <Link href={card.href} className="d25-local-card">
                    <span className="d25-local-media">
                      <img src={card.imageUrl} alt="" width={320} height={240} loading="lazy" decoding="async" />
                    </span>
                    {card.town && (
                      <span className="d25-local-town">
                        <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {card.town}
                      </span>
                    )}
                    <span className="d25-local-name">{card.name}</span>
                    <span className="d25-local-offer">{card.offer}</span>
                    {card.availability && <span className="d25-local-days">{card.availability}</span>}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="d25-fineprint">Photos supplied by each venue. Check the terms on each offer before you go.</p>
          </>
        )}

        <Link
          href={DISH25_ROUTES.local}
          className="d25-textlink d25-textlink--center"
          data-home-event="dish25_local_click"
          data-home-location="local"
        >
          See all local offers
        </Link>

        <div className="d25-local-cta" data-d25-avoid>
          {pricing ? (
            <div className="d25-price">
              <p className="d25-price-line">
                <span className="d25-price-was">
                  <span className="sr-only">Usually </span>
                  <s>{pricing.regular}</s>
                </span>
                <strong className="d25-price-now">{pricing.discounted}</strong>
                <span className="d25-price-unit">/month</span>
              </p>
              <p className="d25-price-note">
                {`${pricing.percentOff}% off with DISH25${pricing.duration ? ` ${pricing.duration}, then ${pricing.regular}/month` : ""}. Final price shown at checkout.`}
              </p>
            </div>
          ) : (
            <p className="d25-price-note">Your DISH25 saving and Premium price are shown at checkout before you pay.</p>
          )}
          <PremiumButton location="local" className="d25-btn d25-btn--primary d25-btn--block" />
          <CopyCode variant="inline" location="local" />
        </div>
      </div>
    </section>
  )
}
