import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { HOME_ROUTES } from "@/components/homepage/routes"

const categories = [
  {
    title: "Big chain offers",
    chip: "Free to access",
    href: HOME_ROUTES.national,
    image: "big-chain",
    event: "home_national_cta_click",
    location: "category_big_chain",
  },
  {
    title: "Independent offers",
    chip: "Member savings",
    href: HOME_ROUTES.local,
    image: "independent",
    event: "home_local_cta_click",
    location: "category_independent",
  },
]

export function CategoryRoutes() {
  return (
    <section aria-label="Offer categories" className="eo-container" data-reveal>
      <div className="eo-categories">
        {categories.map((category) => {
          const [first, ...rest] = category.title.split(" ")
          const last = rest.pop()
          return (
            <Link
              key={category.title}
              href={category.href}
              data-home-event={category.event}
              data-home-location={category.location}
              className="eo-category"
            >
              <picture>
                <source
                  media="(min-width: 768px)"
                  srcSet={`/images/homepage/campaign/${category.image}-desktop.webp`}
                  width={1440}
                  height={269}
                />
                <img
                  src={`/images/homepage/campaign/${category.image}-mobile.webp`}
                  alt=""
                  width={840}
                  height={301}
                  decoding="async"
                />
              </picture>
              <div className="eo-category-copy">
                <h2>
                  {[first, ...rest].join(" ")}
                  <br />
                  {last}
                </h2>
                <span className="eo-chip">
                  {category.chip}
                  <ArrowRight className="eo-arrow h-4 w-4" aria-hidden="true" />
                </span>
              </div>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
