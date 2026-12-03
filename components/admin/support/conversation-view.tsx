"use client"

import { useEffect, useRef, useState } from "react"
import useSWR from "swr"
import { formatDateTime } from "@/lib/support/format"
import { ArrowLeft, Info, Loader2, ShieldAlert } from "lucide-react"
import { toast } from "react-toastify"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { CustomerPanel } from "@/components/admin/support/customer-panel"
import { MessageCard } from "@/components/admin/support/message-card"
import { ReplyComposer } from "@/components/admin/support/reply-composer"
import { STATUS_LABELS, StatusBadge } from "@/components/admin/support/status-badge"
import {
  describeError,
  supportFetch,
  type ConversationDetail,
  type ConversationStatus,
  type SenderVerification,
  type SupportMessage,
} from "@/lib/support/client"

/** The most recent customer-written message decides how much the thread's sender can be trusted. */
function threadVerification(messages: SupportMessage[], fallbackVerified: boolean): SenderVerification {
  const inbound = messages.filter((message) => message.direction === "inbound")
  const latest = [...inbound].reverse().find((message) => !message.isAutoReply) ?? inbound[inbound.length - 1]
  return latest?.verification ?? (fallbackVerified ? "verified" : "unknown")
}

const UNASSIGNED = "__unassigned__"

const AUDIT_LABELS: Record<string, string> = {
  reply_sent: "sent a reply",
  reply_failed: "attempted a reply that failed",
  status_changed: "changed the status",
  assigned: "assigned the conversation",
  unassigned: "unassigned the conversation",
}

interface Props {
  conversationId: string
  currentAdminId: string
  onBack: () => void
  onChanged: () => void
}

export function ConversationView({ conversationId, currentAdminId, onBack, onChanged }: Props) {
  const detailUrl = `/api/admin/support/conversations/${conversationId}`
  const [saving, setSaving] = useState(false)
  const [recoveringId, setRecoveringId] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const { data, error, isLoading, mutate } = useSWR<ConversationDetail>(`${detailUrl}?markRead=1`, supportFetch, {
    refreshInterval: 30_000,
    onSuccess: onChanged,
  })
  const assignees = useSWR<{ admins: Array<{ id: string; name: string; email: string | null }> }>(
    "/api/admin/support/assignees",
    supportFetch,
  )

  const messageCount = data?.messages.length ?? 0
  // Scrolls only the message pane, so the page and the pinned reply box never move.
  useEffect(() => {
    const pane = scrollRef.current
    if (messageCount > 0 && pane) pane.scrollTop = pane.scrollHeight
  }, [messageCount])

  async function recover(messageId: string) {
    setRecoveringId(messageId)
    try {
      const updated = await supportFetch<ConversationDetail & { updatedFields: string[] }>(
        `/api/admin/support/messages/${messageId}/recover`,
        { method: "POST" },
      )
      await mutate(updated, { revalidate: false })
      onChanged()
      if (updated.updatedFields.length > 0) toast.success("Email content retrieved from Resend.")
      else toast.info("Resend has no further content for this email.")
    } catch (recoverError) {
      toast.error(describeError(recoverError))
    } finally {
      setRecoveringId(null)
    }
  }

  async function update(patch: { status?: ConversationStatus; assignedAdminId?: string | null }) {
    setSaving(true)
    try {
      const updated = await supportFetch<ConversationDetail>(detailUrl, { method: "PATCH", body: JSON.stringify(patch) })
      await mutate(updated, { revalidate: false })
      onChanged()
    } catch (updateError) {
      toast.error(describeError(updateError))
    } finally {
      setSaving(false)
    }
  }

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading conversation" />
      </div>
    )
  }
  if (error || !data) {
    return (
      <div className="flex flex-col items-start gap-3 p-4">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="mr-1 h-4 w-4" aria-hidden /> Back
        </Button>
        <p role="alert" className="text-sm text-destructive">
          {describeError(error)}
        </p>
      </div>
    )
  }

  const { conversation, messages, customer, audit } = data
  const admins = assignees.data?.admins ?? []
  const assignedValue = conversation.assignedAdmin?.id ?? UNASSIGNED
  const verification = threadVerification(messages, conversation.senderVerified)

  return (
    <>
      <header className="flex shrink-0 flex-col gap-3 border-b p-3 md:p-4">
        <div className="flex items-start gap-2">
          <Button variant="ghost" size="icon" className="shrink-0 md:hidden" onClick={onBack} aria-label="Back to conversations">
            <ArrowLeft className="h-4 w-4" aria-hidden />
          </Button>
          <div className="min-w-0 flex-1">
            <h2 className="text-pretty text-lg font-semibold leading-snug">{conversation.subject}</h2>
            <p className="truncate text-sm text-muted-foreground">
              {conversation.customerName ? `${conversation.customerName} · ` : ""}
              {conversation.customerEmail} · <span className="font-mono">{conversation.referenceCode}</span>
            </p>
          </div>
          <StatusBadge status={conversation.status} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={conversation.status}
            onValueChange={(value) => update({ status: value as ConversationStatus })}
            disabled={saving}
          >
            <SelectTrigger className="h-8 w-32 text-sm" aria-label="Conversation status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(STATUS_LABELS) as ConversationStatus[]).map((status) => (
                <SelectItem key={status} value={status}>
                  {STATUS_LABELS[status]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={assignedValue}
            onValueChange={(value) => update({ assignedAdminId: value === UNASSIGNED ? null : value })}
            disabled={saving || assignees.isLoading}
          >
            <SelectTrigger className="h-8 w-48 text-sm" aria-label="Assigned team member">
              <SelectValue placeholder="Assign" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
              {conversation.assignedAdmin && !admins.some((admin) => admin.id === conversation.assignedAdmin?.id) && (
                <SelectItem value={conversation.assignedAdmin.id}>{conversation.assignedAdmin.name}</SelectItem>
              )}
              {admins.map((admin) => (
                <SelectItem key={admin.id} value={admin.id}>
                  {admin.id === currentAdminId ? `${admin.name} (you)` : admin.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {conversation.assignedAdmin?.id !== currentAdminId && (
            <Button variant="outline" size="sm" disabled={saving} onClick={() => update({ assignedAdminId: currentAdminId })}>
              Assign to me
            </Button>
          )}
          {saving && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Saving" />}
        </div>

        {verification === "failed" && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm leading-relaxed text-destructive"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {"This email failed sender authentication (DMARC, or both SPF and DKIM, failed), so the address may be spoofed. It has not been linked to a customer account. Do not share account details or make account changes."}
          </p>
        )}
        {verification === "unknown" && (
          <p className="flex items-start gap-2 rounded-md border bg-muted/60 p-2 text-sm leading-relaxed text-muted-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {"Sender not verified: Resend found no DKIM or DMARC pass, which is common for forwarded mail and isn't evidence of spoofing. The conversation hasn't been linked to a customer account, so confirm identity before sharing account details."}
          </p>
        )}
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="flex flex-col gap-4 p-3 md:p-4">
          <CustomerPanel customer={customer} />
          <ol className="flex flex-col gap-3" aria-label="Messages">
            {messages.map((message) => (
              <li key={message.id}>
                <MessageCard
                  message={message}
                  onRecover={recover}
                  recovering={recoveringId === message.id}
                  recoverDisabled={recoveringId !== null}
                />
              </li>
            ))}
          </ol>
          {audit.length > 0 && (
            <details className="rounded-md border p-3 text-sm">
              <summary className="cursor-pointer font-medium">Activity ({audit.length})</summary>
              <ul className="mt-2 flex flex-col gap-1.5 text-muted-foreground">
                {audit.map((entry) => (
                  <li key={entry.id} className="leading-relaxed">
                    <time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt)}</time>
                    {" — "}
                    <span className="text-foreground">{entry.actor.name}</span> {AUDIT_LABELS[entry.action] ?? entry.action}
                    {entry.action === "status_changed" && typeof entry.details.to === "string"
                      ? ` to ${STATUS_LABELS[entry.details.to as ConversationStatus] ?? entry.details.to}`
                      : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>

      <ReplyComposer
        conversationId={conversationId}
        recipient={conversation.customerEmail}
        verification={verification}
        onSent={async (updated) => {
          await mutate(updated, { revalidate: false })
          onChanged()
        }}
      />
    </>
  )
}
