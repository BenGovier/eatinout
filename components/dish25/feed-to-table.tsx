import Image from "next/image"
import { Ticket, MapPin, ConciergeBell } from "lucide-react"
import { PremiumButton } from "@/components/dish25/offer-provider"

const steps = [
  {
    icon: Ticket,
    title: "Join EatinOut",
    body: "Choose Premium and enter DISH25 at checkout for 25% off your membership. Or create a free account for big chain offers.",
  },
  {
    icon: MapPin,
    title: "Choose an offer",
    body: "Find a deal near you and check the days, times and any booking requirements.",
  },
  {
    icon: ConciergeBell,
    title: "Follow the venue's instructions",
    body: "Redeem by following the instructions on the offer. Independent offers use an EatinOut voucher.",
  },
]

export function FeedToTable() {
  return (
    <section className="d25-feed" aria-labelledby="d25-feed-title">
      <div className="d25-container d25-feed-inner">
        <div className="d25-feed-media">
          <Image
            src="/images/dish25/room.webp"
            alt="A busy, warmly lit restaurant dining room with diners and a server"
            width={1536}
            height={1024}
            sizes="(min-width: 1024px) 560px, 100vw"
            loading="lazy"
          />
        </div>
        <div className="d25-feed-copy">
          <p className="d25-eyebrow d25-eyebrow--red">How it works</p>
          <h2 id="d25-feed-title" className="d25-h2">
            From your feed <em>to your table</em>
          </h2>
          <ol className="d25-steps">
            {steps.map((step) => (
              <li key={step.title}>
                <step.icon className="d25-step-icon" aria-hidden="true" />
                <div>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div data-d25-avoid>
            <PremiumButton location="how_it_works" className="d25-btn d25-btn--primary d25-btn--block" />
          </div>
        </div>
      </div>
    </section>
  )
}
