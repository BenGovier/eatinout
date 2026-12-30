import Image from "next/image"
import { CopyCode } from "@/components/dish25/copy-code"
import { PremiumButton } from "@/components/dish25/offer-provider"

export function Dish25Hero() {
  return (
    <section className="d25-hero" aria-labelledby="d25-hero-title" data-d25-hero>
      <div className="d25-hero-media">
        <Image
          src="/images/dish25/table.webp"
          alt="A restaurant table with pasta, burrata, steak, fries and spritz cocktails in warm evening light"
          fill
          priority
          sizes="100vw"
          className="d25-hero-img"
        />
      </div>
      <div className="d25-hero-copy">
        <p className="d25-eyebrow d25-eyebrow--gold">For Dishcover in Food followers</p>
        <h1 id="d25-hero-title" className="d25-hero-title">
          <span className="d25-nowrap">25% off EatinOut</span> <em>membership</em>
        </h1>
        <p className="d25-hero-lede">
          {"Free restaurant offers at the UK's biggest chains. Exclusive local discounts with Premium."}
        </p>
        <PremiumButton location="hero" className="d25-btn d25-btn--primary d25-btn--block" />
        <CopyCode variant="inline" location="hero" />
        <a
          href="#d25-national"
          className="d25-textlink d25-textlink--light"
          data-home-event="dish25_explore_free_click"
          data-home-location="hero"
        >
          Explore free restaurant offers
        </a>
      </div>
    </section>
  )
}
