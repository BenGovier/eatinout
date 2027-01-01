import Link from "next/link"
import { Plus } from "lucide-react"
import { DISH25_ROUTES } from "@/components/dish25/campaign"

const faqs: { q: string; a: React.ReactNode }[] = [
  {
    q: "Are big chain offers really free?",
    a: "Yes. Big chain offers are free to access. Where an offer needs an account, create a free EatinOut account. No subscription is needed.",
  },
  {
    q: "What does DISH25 cover?",
    a: "DISH25 takes 25% off EatinOut Premium membership. It is not a discount on your restaurant bill. Each restaurant sets its own offer, and you don't need to give DISH25 to the restaurant.",
  },
  {
    q: "How do I use DISH25?",
    a: "Choose Premium, then enter DISH25 at checkout. Check the discount and renewal price shown before you confirm.",
  },
  {
    q: "How do I redeem an offer?",
    a: "Follow the redemption instructions on the offer. Independent offers are redeemed with an EatinOut voucher. Some big chain offers take you to the restaurant's own website to claim or book.",
  },
  {
    q: "Does membership renew?",
    a: (
      <>
        {"Premium renews until you cancel, and you can cancel anytime. See the "}
        <Link href={DISH25_ROUTES.membershipTerms} className="d25-inline-link">
          membership terms
        </Link>
        {" for full details."}
      </>
    ),
  },
]

export function Dish25Faq() {
  return (
    <section className="d25-faq" aria-labelledby="d25-faq-title">
      <div className="d25-container d25-container--narrow">
        <h2 id="d25-faq-title" className="d25-h2">
          Good to <em>know</em>
        </h2>
        <div className="d25-faq-list">
          {faqs.map((faq) => (
            <details key={faq.q} className="d25-faq-item">
              <summary>
                <span>{faq.q}</span>
                <Plus className="d25-faq-icon" aria-hidden="true" />
              </summary>
              <p>{faq.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
