import type { Metadata } from "next"
import { cookies } from "next/headers"
import jwt from "jsonwebtoken"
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
    <main className="min-h-screen bg-[#F6F7F8] text-[#20242B]">
      <div className="mx-auto flex max-w-5xl flex-col gap-10 px-5 py-12 md:flex-row md:gap-16 md:py-20">
        <header className="flex flex-col gap-5 md:w-2/5 md:pt-2">
          <p className="text-sm font-semibold uppercase tracking-wider text-[#EB221C]">Contact</p>
          <h1 className="text-balance text-4xl font-bold leading-tight tracking-tight md:text-5xl">
            How can we help?
          </h1>
          <p className="text-pretty text-lg leading-relaxed text-[#5D636C]">
            Send us a message and a real person from the Eatinout team will reply by email, usually within one
            working day.
          </p>
          <dl className="flex flex-col gap-4 border-t border-[#E3E5E8] pt-5 text-sm leading-relaxed">
            <div className="flex flex-col gap-1">
              <dt className="font-semibold">Prefer email?</dt>
              <dd>
                <a href="mailto:info@eatinout.com" className="text-[#5D636C] underline underline-offset-4 hover:text-[#20242B]">
                  info@eatinout.com
                </a>
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="font-semibold">Own a restaurant?</dt>
              <dd className="text-[#5D636C]">Choose “Restaurant partnership” as your topic, or book a call with us.</dd>
            </div>
          </dl>
        </header>

        <div className="md:w-3/5">
          <ContactForm prefill={prefill} />
        </div>
      </div>
    </main>
  )
}
