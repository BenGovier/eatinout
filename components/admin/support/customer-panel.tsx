import Link from "next/link"
import { formatDate } from "@/lib/support/format"
import { UserRound } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import type { ConversationDetail } from "@/lib/support/client"

export function CustomerPanel({ customer }: { customer: ConversationDetail["customer"] }) {
  if (!customer) {
    return (
      <p className="rounded-md border border-dashed p-3 text-sm leading-relaxed text-muted-foreground">
        No linked customer account. Accounts are linked only when the sender is verified and matches a registered email.
      </p>
    )
  }

  const membership = customer.isTrialing ? "Trial" : customer.subscriptionStatus ?? "No subscription"

  return (
    <section aria-label="Linked customer" className="flex items-start gap-3 rounded-md border p-3">
      <UserRound className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{customer.name}</span>
          <Badge variant="outline" className="font-normal capitalize">
            {membership.replace(/_/g, " ")}
          </Badge>
          {customer.role && customer.role !== "user" && (
            <Badge variant="secondary" className="font-normal capitalize">
              {customer.role}
            </Badge>
          )}
        </div>
        <span className="truncate text-muted-foreground">{customer.email}</span>
        <span className="text-xs text-muted-foreground">
          {customer.memberSince ? `Member since ${formatDate(customer.memberSince)} · ` : ""}
          <Link href={`/admin/users?search=${encodeURIComponent(customer.email ?? "")}`} className="underline underline-offset-2">
            Open in Users
          </Link>
        </span>
      </div>
    </section>
  )
}
