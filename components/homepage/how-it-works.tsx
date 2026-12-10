const steps = [
  { icon: "/images/homepage/icons/search.svg", title: "Browse offers", body: "Discover free national offers and local member savings." },
  { icon: "/images/homepage/icons/offer-ticket.svg", title: "Choose your offer", body: "Pick an offer and follow the restaurant's redemption steps." },
  { icon: "/images/homepage/icons/dining.svg", title: "Dine and save", body: "Enjoy your meal and your saving." },
]

export function HowItWorks() {
  return (
    <section aria-labelledby="how-heading" className="bg-[var(--eo-white)] py-10 md:py-14">
      <div className="mx-auto max-w-[1200px] px-4 md:px-6 lg:px-8">
        <div className="eo-reveal md:text-center">
          <h2 id="how-heading" className="text-balance text-3xl font-black tracking-tight text-[var(--eo-ink)] md:text-4xl">
            How it works
          </h2>
          <p className="mt-2 text-base leading-relaxed text-[var(--eo-muted)]">Start saving in three simple steps.</p>
        </div>

        <ol className="mt-6 grid gap-4 md:mt-8 md:grid-cols-3 md:gap-6">
          {steps.map((step, i) => (
            <li
              key={step.title}
              className={`eo-reveal ${i === 1 ? "eo-reveal-2" : i === 2 ? "eo-reveal-3" : ""} flex items-start gap-4 rounded-2xl bg-[var(--eo-cream)] p-5 md:flex-col md:p-6`}
            >
              <span className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[var(--eo-pink)]">
                <img src={step.icon} alt="" width={28} height={28} className="h-7 w-7" />
                <span className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--eo-red)] text-xs font-black text-[var(--eo-white)]">
                  {i + 1}
                </span>
              </span>
              <div>
                <h3 className="text-lg font-extrabold text-[var(--eo-ink)]">{step.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-[var(--eo-muted)] md:text-base">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-5 text-sm leading-relaxed text-[var(--eo-muted)] md:text-center">
          Redemption varies by restaurant. Some offers use a code, others a link or a booking.
        </p>
      </div>
    </section>
  )
}
