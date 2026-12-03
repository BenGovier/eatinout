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
  sent: "Sent",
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
