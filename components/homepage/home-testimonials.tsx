import { reviews } from "@/components/asignup/social-proof"

/** Existing customer reviews, shown compactly. */
export function HomeTestimonials() {
  return (
    <section aria-labelledby="reviews-heading" className="border-t border-[var(--eo-line)] py-10 md:py-12">
      <div className="mx-auto max-w-[1180px] px-4 md:px-6">
        <h2 id="reviews-heading" className="text-balance text-2xl font-extrabold tracking-tight text-[var(--eo-ink)] md:text-center md:text-3xl">
          What members say
        </h2>
        <ul className="eo-scroller -mx-4 mt-5 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 md:-mx-6 md:scroll-px-6 md:px-6 lg:mx-0 lg:grid lg:grid-cols-5 lg:overflow-visible lg:px-0">
          {reviews.map((review) => (
            <li key={review.name} className="w-[78%] max-w-[280px] shrink-0 snap-start lg:w-auto lg:max-w-none">
              <figure className="flex h-full flex-col justify-between gap-3 rounded-2xl bg-[var(--eo-white)] p-4">
                <blockquote className="text-sm font-semibold leading-relaxed text-[var(--eo-ink)]">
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
