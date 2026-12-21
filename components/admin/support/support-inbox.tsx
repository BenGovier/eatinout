"use client"

import { useCallback, useState } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import useSWR from "swr"
import { Inbox, Loader2 } from "lucide-react"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { ConversationList } from "@/components/admin/support/conversation-list"
import { ConversationView } from "@/components/admin/support/conversation-view"
import { CustomerCrmPanel } from "@/components/admin/support/customer-crm-panel"
import { SetupNotice } from "@/components/admin/support/setup-notice"
import { describeError, supportFetch, type SupportSummary } from "@/lib/support/client"
import { cn } from "@/lib/utils"

export function SupportInbox() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const selectedId = searchParams.get("c")
  const [customerSheetOpen, setCustomerSheetOpen] = useState(false)

  const summary = useSWR<SupportSummary>("/api/admin/support/summary", supportFetch, { refreshInterval: 60_000 })

  const select = useCallback(
    (id: string | null) => {
      const params = new URLSearchParams(searchParams.toString())
      if (id) params.set("c", id)
      else params.delete("c")
      const query = params.toString()
      setCustomerSheetOpen(false)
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

  const unread = summary.data.unreadConversations

  return (
    // Bleeds over the admin shell's responsive gutter so the inbox uses the whole workspace below the top bar.
    <div className="m-[calc(var(--admin-gutter)*-1)] flex h-[calc(100dvh-var(--admin-topbar-height))] min-h-[30rem] overflow-hidden bg-background">
      <section
        aria-label="Conversations"
        className={cn(
          "w-full min-w-0 flex-col border-r md:flex md:w-80 md:shrink-0 lg:w-96",
          selectedId ? "hidden" : "flex",
        )}
      >
        <header className="flex shrink-0 items-baseline justify-between gap-2 border-b px-4 py-3">
          <h1 className="text-lg font-semibold">Support Inbox</h1>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {unread === 0 ? "All caught up" : `${unread} unread`}
          </span>
        </header>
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
            onOpenCustomer={() => setCustomerSheetOpen(true)}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground">
            <Inbox className="h-8 w-8" aria-hidden />
            Select a conversation to read and reply.
          </div>
        )}
      </section>

      {selectedId && (
        <aside aria-label="Customer" className="hidden w-80 shrink-0 flex-col overflow-y-auto border-l xl:flex 2xl:w-96">
          <CustomerCrmPanel conversationId={selectedId} />
        </aside>
      )}

      {selectedId && (
        <Sheet open={customerSheetOpen} onOpenChange={setCustomerSheetOpen}>
          <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-md xl:hidden">
            <SheetHeader className="border-b px-4 py-3 text-left">
              <SheetTitle>Customer</SheetTitle>
              <SheetDescription className="sr-only">Customer account linked to this conversation</SheetDescription>
            </SheetHeader>
            <CustomerCrmPanel conversationId={selectedId} />
          </SheetContent>
        </Sheet>
      )}
    </div>
  )
}
