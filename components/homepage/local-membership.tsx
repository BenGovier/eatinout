import Link from "next/link"
import { ArrowRight, Check, MapPin } from "lucide-react"
import { HOME_ROUTES } from "@/components/homepage/routes"

const benefits = [
  "Member-only offers at independent local restaurants",
  "Save up to 50% off your total bill",
  "Browse every local offer before you join",
]

export function LocalMembership() {
  return (
    <section aria-labelledby="local-heading" className="bg-[var(--eo-cream)] py-10 md:py-14">
      <div className="mx-auto max-w-[1200px] px-4 md:px-6 lg:px-8">
        <div className="eo-reveal grid overflow-hidden rounded-3xl bg-[var(--eo-white)] md:grid-cols-2">
          <div className="flex flex-col gap-5 p-6 md:p-10">
            <div className="flex flex-wrap gap-2">
              <span className="rounded-full bg-[var(--eo-cream)] px-3 py-1 text-xs font-bold text-[var(--eo-ink)]">
                National offers: Free
              </span>
              <span className="rounded-full bg-[var(--eo-pink)] px-3 py-1 text-xs font-bold text-[var(--eo-red)]">
                Local offers: Membership
              </span>
            </div>
            <div>
              <h2 id="local-heading" className="text-balance text-3xl font-black tracking-tight text-[var(--eo-ink)] md:text-4xl">
                Love eating out locally?
              </h2>
              <p className="mt-2 text-base leading-relaxed text-[var(--eo-muted)]">
                Upgrade to an EatinOut membership for exclusive savings at local restaurants in your area.
              </p>
            </div>

            <ul className="flex flex-col gap-3">
              {benefits.map((benefit) => (
                <li key={benefit} className="flex items-start gap-3 text-base leading-relaxed text-[var(--eo-ink)]">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--eo-pink)]">
                    <Check className="h-4 w-4 text-[var(--eo-red)]" aria-hidden="true" />
                  </span>
                  {benefit}
                </li>
              ))}
            </ul>

            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link
                href={HOME_ROUTES.local}
                data-home-event="home_local_cta_click"
                data-home-location="local_membership_find"
                className="eo-btn inline-flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[var(--eo-red)] px-6 text-base font-bold text-[var(--eo-white)] hover:bg-[var(--eo-red-hover)]"
              >
                <MapPin className="h-5 w-5" aria-hidden="true" />
                Find restaurants near me
              </Link>
              <Link
                href={HOME_ROUTES.memberTrial}
                data-home-event="home_membership_trial_click"
                data-home-location="local_membership"
                className="eo-btn inline-flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full border-2 border-[var(--eo-ink)] px-6 text-base font-bold text-[var(--eo-ink)] hover:bg-[var(--eo-ink)] hover:text-[var(--eo-white)]"
              >
                Start 30-day free trial
                <ArrowRight className="eo-arrow h-5 w-5" aria-hidden="true" />
              </Link>
            </div>
            <p className="text-sm text-[var(--eo-muted)]">30-day free trial, then £4.99/month. Cancel anytime.</p>
          </div>

          <div className="relative min-h-[220px] md:min-h-0">
            <img
              src="/images/homepage/food/pasta-thumbnail.webp"
              alt="A plate of fresh pasta at a local restaurant"
              loading="lazy"
              decoding="async"
              width={400}
              height={400}
              className="absolute inset-0 h-full w-full object-cover"
            />
          </div>
        </div>
      </div>
    </section>
  )
}
