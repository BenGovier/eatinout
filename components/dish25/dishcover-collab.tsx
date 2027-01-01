import { CopyCode } from "@/components/dish25/copy-code"

export function DishcoverCollab() {
  return (
    <section className="d25-collab" aria-labelledby="d25-collab-title">
      <div className="d25-container d25-collab-inner">
        <img
          src="/images/dish25/dishcover-in-food.webp"
          alt="Dishcover in Food"
          width={1254}
          height={1254}
          loading="lazy"
          decoding="async"
          className="d25-collab-badge"
        />
        <div className="d25-collab-copy">
          <p className="d25-eyebrow d25-eyebrow--gold">Dishcover in Food × EatinOut</p>
          <h2 id="d25-collab-title" className="d25-collab-title">
            An exclusive membership discount for <em>Dishcover in Food followers.</em>
          </h2>
          <CopyCode variant="inline" location="collab" />
        </div>
      </div>
    </section>
  )
}
