import { Badge } from "@/components/ui/badge"
import type { ConversationStatus } from "@/lib/support/client"

export const STATUS_LABELS: Record<ConversationStatus, string> = {
  open: "Open",
  pending: "Pending",
  resolved: "Resolved",
}

const VARIANTS = { open: "default", pending: "secondary", resolved: "outline" } as const

export function StatusBadge({ status }: { status: ConversationStatus }) {
  return <Badge variant={VARIANTS[status]}>{STATUS_LABELS[status]}</Badge>
}

const DELIVERY_LABELS: Record<string, string> = {
  sending: "Sending",
  // Resend accepted the reply. Delivery events go to the sending team, not to the inbox webhook,
  // so this usually stays the final status rather than turning into "Delivered".
  sent: "Sent (delivery not confirmed)",
  delivery_delayed: "Delayed",
  delivered: "Delivered",
  bounced: "Bounced",
  complained: "Marked as spam",
  failed: "Failed",
}

export function DeliveryBadge({ status }: { status: string }) {
  const problem = status === "bounced" || status === "complained" || status === "failed"
  return (
    <Badge variant={problem ? "destructive" : "outline"} className="font-normal">
      {DELIVERY_LABELS[status] ?? status}
    </Badge>
  )
}
