import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { HOME_ROUTES } from "@/components/homepage/routes"

export function LocalMembership() {
  return (
    <section aria-labelledby="local-heading" className="eo-container" data-reveal>
      <div className="eo-membership eo-reveal">
        <picture>
          <source
            media="(min-width: 768px)"
            srcSet="/images/homepage/campaign/membership-desktop.webp"
            width={1440}
            height={270}
          />
          <img
            src="/images/homepage/campaign/membership-mobile.webp"
            alt=""
            width={840}
            height={303}
            loading="lazy"
            decoding="async"
          />
        </picture>
        <div className="eo-membership-copy">
          <p className="eo-eyebrow">{"Independent offers \u00B7 Membership"}</p>
          <h2 id="local-heading">
            Love local.
            <br />
            Spend less.
          </h2>
          <p className="eo-membership-body">Exclusive dining discounts near you.</p>
          <Link
            href={HOME_ROUTES.memberTrial}
            data-home-event="home_membership_trial_click"
            data-home-location="local_membership"
            className="eo-btn eo-btn-light"
          >
            Start 30-day free trial
            <ArrowRight className="eo-arrow h-4 w-4" aria-hidden="true" />
          </Link>
          <small>Then £4.99/month. Cancel anytime.</small>
        </div>
      </div>
    </section>
  )
}
