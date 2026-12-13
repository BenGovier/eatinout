import type { Metadata } from "next"
import { AcceptInviteForm } from "@/components/auth/accept-invite-form"

export const metadata: Metadata = {
  title: "Accept staff invitation | EatinOut",
  robots: { index: false, follow: false },
}

export default async function AcceptInvitePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>
}) {
  const { token } = await searchParams
  const value = typeof token === "string" ? token : ""
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#faf7f1] px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-[#ecdfcb] bg-card p-6 shadow-md shadow-black/5 md:p-7">
        <AcceptInviteForm token={value} />
      </div>
    </main>
  )
}
