import { Star } from "lucide-react"
import { reviews } from "@/components/asignup/social-proof"

export function HomeTestimonials() {
  return (
    <section aria-labelledby="reviews-heading" className="bg-[var(--eo-cream)] py-10 md:py-14">
      <div className="mx-auto max-w-[1200px] px-4 md:px-6 lg:px-8">
        <div className="eo-reveal flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
          <h2 id="reviews-heading" className="text-balance text-3xl font-black tracking-tight text-[var(--eo-ink)] md:text-4xl">
            Loved by people who eat out
          </h2>
          <p className="flex items-center gap-2 text-sm font-semibold text-[var(--eo-ink)]">
            <span className="flex" aria-hidden="true">
              {[0, 1, 2, 3, 4].map((i) => (
                <Star key={i} className="h-4 w-4 fill-[var(--eo-red)] text-[var(--eo-red)]" />
              ))}
            </span>
            Rated 4.8 by EatinOut members
          </p>
        </div>

        <ul className="eo-scroller -mx-4 mt-6 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-1 md:-mx-6 md:scroll-px-6 md:px-6 lg:mx-0 lg:grid lg:grid-cols-5 lg:overflow-visible lg:px-0">
          {reviews.map((review) => (
            <li key={review.name} className="w-[78%] max-w-[280px] shrink-0 snap-start lg:w-auto lg:max-w-none">
              <figure className="flex h-full flex-col justify-between gap-4 rounded-2xl bg-[var(--eo-white)] p-5">
                <blockquote className="text-base font-bold leading-snug text-[var(--eo-ink)]">
                  {`\u201C${review.quote}\u201D`}
                </blockquote>
                <figcaption className="text-sm text-[var(--eo-muted)]">
                  {review.name}, {review.location}
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
