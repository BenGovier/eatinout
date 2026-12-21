"use client"

import Link from "next/link"
import useSWR from "swr"
import { Loader2, MessageSquare } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { StatusBadge } from "@/components/admin/support/status-badge"
import { describeError, supportFetch, type CustomerHistoryItem } from "@/lib/support/client"
import { formatRelative } from "@/lib/support/format"

interface CustomerSupportHistory {
  linked: Array<CustomerHistoryItem & { linkSource: "auto_verified" | "manual" }>
  unlinkedSameEmail: CustomerHistoryItem[]
}

function ConversationRows({ items, showSource }: { items: Array<CustomerHistoryItem & { linkSource?: string }>; showSource?: boolean }) {
  return (
    <ul className="flex flex-col divide-y rounded-md border">
      {items.map((item) => (
        <li key={item.id}>
          <Link
            href={`/admin/support?c=${item.id}`}
            className="flex flex-col gap-1 px-3 py-2.5 text-sm transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium">{item.subject.trim() || "(no subject)"}</span>
              {item.unreadCount > 0 && (
                <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                  {item.unreadCount}
                  <span className="sr-only"> unread</span>
                </span>
              )}
              <StatusBadge status={item.status} />
            </span>
            <span className="text-xs text-muted-foreground">
              {item.referenceCode} · {formatRelative(item.lastMessageAt)}
              {showSource && item.linkSource && (item.linkSource === "manual" ? " · Linked manually" : " · Verified sender")}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function CustomerSupportConversations({ userId }: { userId: string }) {
  const { data, error, isLoading } = useSWR<CustomerSupportHistory>(
    `/api/admin/support/customers/${encodeURIComponent(userId)}/conversations`,
    supportFetch,
  )

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquare className="h-5 w-5" aria-hidden />
          Support Conversations
        </CardTitle>
        <CardDescription>Emails this customer has sent to the support inbox.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading support conversations" />
        ) : error ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {describeError(error)}
          </p>
        ) : !data || (data.linked.length === 0 && data.unlinkedSameEmail.length === 0) ? (
          <p className="text-sm text-muted-foreground">No support conversations yet.</p>
        ) : (
          <>
            {data.linked.length > 0 ? (
              <ConversationRows items={data.linked} showSource />
            ) : (
              <p className="text-sm text-muted-foreground">No conversations are linked to this account.</p>
            )}
            {data.unlinkedSameEmail.length > 0 && (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-medium">Not linked: same email address</h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {"These came from this account's email address but the sender couldn't be verified, so they haven't been linked. Open one to review and link it manually."}
                </p>
                <ConversationRows items={data.unlinkedSameEmail} />
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
