"use client"

import { useCallback } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import useSWR from "swr"
import { Loader2 } from "lucide-react"
import { ConversationList } from "@/components/admin/support/conversation-list"
import { ConversationView } from "@/components/admin/support/conversation-view"
import { SetupNotice } from "@/components/admin/support/setup-notice"
import { describeError, supportFetch, type SupportSummary } from "@/lib/support/client"
import { cn } from "@/lib/utils"

export function SupportInbox() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const selectedId = searchParams.get("c")

  const summary = useSWR<SupportSummary>("/api/admin/support/summary", supportFetch, { refreshInterval: 60_000 })

  const select = useCallback(
    (id: string | null) => {
      const params = new URLSearchParams(searchParams.toString())
      if (id) params.set("c", id)
      else params.delete("c")
      const query = params.toString()
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    },
    [pathname, router, searchParams],
  )

  if (summary.isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading support inbox" />
      </div>
    )
  }
  if (summary.error) {
    return (
      <p role="alert" className="rounded-md border p-4 text-sm text-destructive">
        {describeError(summary.error)}
      </p>
    )
  }
  if (!summary.data?.configured) return <SetupNotice missing={summary.data?.missing ?? []} />

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Support Inbox</h1>
          <p className="text-sm text-muted-foreground">
            {summary.data.unreadConversations === 0
              ? "No unread conversations"
              : `${summary.data.unreadConversations} unread conversation${summary.data.unreadConversations === 1 ? "" : "s"}`}
          </p>
        </div>
      </header>

      <div className="flex h-[calc(100dvh-13rem)] min-h-[32rem] overflow-hidden rounded-lg border bg-background">
        <section
          aria-label="Conversations"
          className={cn("w-full flex-col border-r md:flex md:w-80 lg:w-96", selectedId ? "hidden" : "flex")}
        >
          <ConversationList selectedId={selectedId} onSelect={select} onChanged={() => summary.mutate()} />
        </section>
        <section aria-label="Conversation" className={cn("min-w-0 flex-1 flex-col", selectedId ? "flex" : "hidden md:flex")}>
          {selectedId ? (
            <ConversationView
              key={selectedId}
              conversationId={selectedId}
              currentAdminId={summary.data.adminId}
              onBack={() => select(null)}
              onChanged={() => summary.mutate()}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-muted-foreground">
              Select a conversation to read and reply.
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
