"use client"

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"

const faqs = [
  {
    q: "Are national offers really free?",
    a: "Yes. Create a free EatinOut account to use offers from national restaurant brands. No subscription is required.",
  },
  {
    q: "What does local membership add?",
    a: "Membership unlocks exclusive offers at independent local restaurants. It starts with a 30-day free trial, then costs £4.99 a month. Cancel anytime.",
  },
  {
    q: "How do I use an offer?",
    a: "Each restaurant sets its own redemption steps. Some offers use a code, others a link or a booking. The steps are shown on every offer.",
  },
  {
    q: "Is EatinOut a delivery app?",
    a: "No. EatinOut offers are for dining out at the restaurant.",
  },
  {
    q: "Can I see offers before I sign up?",
    a: "Yes. You can browse national and local offers before creating an account.",
  },
]

export function HomeFaq() {
  return (
    <section aria-labelledby="faq-heading" className="bg-[var(--eo-white)] py-10 md:py-14">
      <div className="mx-auto max-w-[760px] px-4 md:px-6">
        <h2 id="faq-heading" className="text-balance text-3xl font-black tracking-tight text-[var(--eo-ink)] md:text-center md:text-4xl">
          Questions, answered
        </h2>
        <Accordion type="single" collapsible className="mt-6">
          {faqs.map((faq, i) => (
            <AccordionItem key={faq.q} value={`faq-${i}`} className="border-[var(--eo-line)]">
              <AccordionTrigger className="min-h-12 text-left text-base font-bold text-[var(--eo-ink)] hover:no-underline">
                {faq.q}
              </AccordionTrigger>
              <AccordionContent className="text-base leading-relaxed text-[var(--eo-muted)]">{faq.a}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  )
}
