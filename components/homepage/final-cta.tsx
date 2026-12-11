import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { HOME_ROUTES } from "@/components/homepage/routes"

export function FinalCta() {
  return (
    <section id="final-cta" aria-labelledby="final-heading" className="eo-join">
      <div className="eo-container" data-reveal>
        <h2 id="final-heading" className="text-balance">
          Your next meal out
          <br />
          just got cheaper.
        </h2>
        <Link
          href={HOME_ROUTES.freeSignup}
          data-home-event="home_registration_start"
          data-home-location="final_cta"
          className="eo-btn"
        >
          Create a free account
          <ArrowRight className="eo-arrow h-5 w-5" aria-hidden="true" />
        </Link>
        <small>Free big chain offers. Membership optional.</small>
      </div>
    </section>
  )
}
