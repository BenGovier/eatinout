import { Badge } from "@/components/ui/badge"
import type { CustomerCandidate } from "@/lib/support/client"

export function membershipLabel(customer: Pick<CustomerCandidate, "isTrialing" | "subscriptionStatus">) {
  if (customer.isTrialing) return "Trial"
  if (!customer.subscriptionStatus) return "No membership"
  const status = customer.subscriptionStatus.replace(/_/g, " ")
  return status.charAt(0).toUpperCase() + status.slice(1)
}

export function MembershipBadge({ customer }: { customer: Pick<CustomerCandidate, "isTrialing" | "subscriptionStatus"> }) {
  const active = customer.isTrialing || customer.subscriptionStatus === "active" || customer.subscriptionStatus === "trialing"
  return (
    <Badge variant={active ? "default" : "outline"} className="shrink-0 font-normal">
      {membershipLabel(customer)}
    </Badge>
  )
}
