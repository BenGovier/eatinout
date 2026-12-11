"use client"

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"

const faqs = [
  {
    q: "Are big chain offers really free?",
    a: "Yes. Big chain offers are free to access. Where an offer needs an account, create a free EatinOut account. No subscription is needed.",
  },
  {
    q: "How do I redeem a big chain offer?",
    a: "Follow the redemption instructions on the offer. Some big chain offers take you to the restaurant's own website to claim or book.",
  },
  {
    q: "What does membership add?",
    a: "Membership unlocks exclusive independent offers at local restaurants, redeemed with an EatinOut voucher. It starts with a 30-day free trial, then costs £4.99 a month. Cancel anytime.",
  },
  {
    q: "Can I see offers before I sign up?",
    a: "Yes. You can browse big chain and independent offers before creating an account.",
  },
  {
    q: "Is EatinOut a delivery app?",
    a: "No. EatinOut offers are for dining out at the restaurant.",
  },
]

export function HomeFaq() {
  return (
    <section aria-labelledby="faq-heading" className="bg-[var(--eo-white)] py-10 md:py-12">
      <div className="mx-auto max-w-[760px] px-4 md:px-6">
        <h2 id="faq-heading" className="text-balance text-2xl font-extrabold tracking-tight text-[var(--eo-ink)] md:text-center md:text-3xl">
          Questions, answered
        </h2>
        <Accordion type="single" collapsible className="mt-4">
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
