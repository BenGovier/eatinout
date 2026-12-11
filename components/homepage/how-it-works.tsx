import { Ticket, UserPlus, UtensilsCrossed } from "lucide-react"

const steps = [
  { icon: UserPlus, title: "Create account", body: "Join for free." },
  { icon: Ticket, title: "Choose an offer", body: "Pick your deal." },
  { icon: UtensilsCrossed, title: "Redeem & save", body: "Follow the offer instructions." },
]

export function HowItWorks() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="how-heading"
      className="eo-container eo-how scroll-mt-20"
      data-reveal
    >
      <h2 id="how-heading">How EatinOut works</h2>
      <p className="eo-strap">Three steps. Zero faff.</p>
      <ol className="eo-steps">
        {steps.map((step, i) => (
          <li key={step.title} className="eo-step" style={{ ["--eo-step" as string]: i }}>
            <span className="eo-step-icon">
              <step.icon aria-hidden="true" strokeWidth={1.8} />
            </span>
            <h3>{`${i + 1}. ${step.title}`}</h3>
            <p>{step.body}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}
