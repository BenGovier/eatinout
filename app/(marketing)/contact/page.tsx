import type { Metadata } from "next"
import Link from "next/link"
import { cookies } from "next/headers"
import jwt from "jsonwebtoken"
import { ArrowRight } from "lucide-react"
import { ContactBubbles } from "@/components/contact/contact-bubbles"
import { ContactForm, type ContactPrefill } from "@/components/contact/contact-form"
import { getJwtSecret } from "@/lib/admin/session"
import { getSupportStore } from "@/lib/support/store"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Contact us | Eatinout",
  description: "Questions about your account, billing or a restaurant partnership? Send the Eatinout team a message.",
}

async function getPrefill(): Promise<ContactPrefill | null> {
  const token = (await cookies()).get("auth_token")?.value
  const secret = getJwtSecret()
  if (!token || !secret) return null
  try {
    const { userId } = jwt.verify(token, secret) as { userId?: unknown }
    if (typeof userId !== "string" || !userId) return null
    const user = await getSupportStore().getUser(userId)
    if (!user || user.is_deleted || user.role !== "user" || !user.email) return null
    const name = [user.first_name, user.last_name].filter(Boolean).join(" ").trim()
    return { name, email: user.email }
  } catch {
    return null
  }
}

export default async function ContactPage() {
  const prefill = await getPrefill()

  return (
    <div className="bg-white text-[#20242B]">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-5 pb-16 pt-8 md:px-8 lg:flex-row lg:gap-20 lg:pb-28 lg:pt-20">
        <header className="flex flex-col gap-6 lg:sticky lg:top-28 lg:w-5/12 lg:self-start">
          <div className="flex items-end justify-between gap-4 lg:flex-col lg:items-start lg:gap-10">
            <div className="flex flex-col gap-4">
              <p className="text-sm font-semibold uppercase tracking-[0.14em] text-[#EB221C]">Contact us</p>
              <h1 className="text-balance text-[2.75rem] font-extrabold leading-[1.02] tracking-tight sm:text-6xl lg:text-7xl">
                {"Let's talk"}
                <span className="text-[#EB221C]">.</span>
              </h1>
            </div>
            <ContactBubbles className="h-28 w-32 shrink-0 sm:h-36 sm:w-44 lg:order-first lg:h-52 lg:w-64" />
          </div>
          <p className="max-w-md text-pretty text-lg leading-relaxed text-[#5D636C]">
            Send us a message and a real person from the Eatinout team will reply by email, usually within one working
            day.
          </p>
          <p className="text-sm leading-relaxed text-[#5D636C]">
            Prefer email?{" "}
            <a
              href="mailto:info@eatinout.com"
              className="font-semibold text-[#20242B] underline decoration-[#EB221C] decoration-2 underline-offset-4 transition-colors hover:text-[#EB221C]"
            >
              info@eatinout.com
            </a>
          </p>
        </header>

        <div className="flex flex-col gap-10 lg:w-7/12">
          <ContactForm prefill={prefill} />

          <Link
            href="/for-restaurants"
            className="group flex items-center justify-between gap-4 border-t border-[#E9EBEE] pt-6 text-[#20242B]"
          >
            <span className="flex flex-col gap-1">
              <span className="text-base font-bold">Own a restaurant?</span>
              <span className="text-sm leading-relaxed text-[#5D636C]">Partner with Eatinout and fill more tables.</span>
            </span>
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#E1E3E7] text-[#EB221C] transition-[border-color,transform] duration-200 group-hover:translate-x-1 group-hover:border-[#EB221C] motion-reduce:transition-none">
              <ArrowRight className="h-5 w-5" aria-hidden="true" />
              <span className="sr-only">Restaurant partnerships</span>
            </span>
          </Link>
        </div>
      </div>
    </div>
  )
}
