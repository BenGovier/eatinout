"use client"

import { useEffect, useState } from "react"
import useSWRInfinite from "swr/infinite"
import { formatRelative } from "@/lib/support/format"
import { Loader2, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { StatusBadge } from "@/components/admin/support/status-badge"
import { describeError, supportFetch, type ConversationPage } from "@/lib/support/client"
import { cn } from "@/lib/utils"

const STATUS_FILTERS = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "pending", label: "Pending" },
  { value: "resolved", label: "Resolved" },
]

interface Props {
  selectedId: string | null
  onSelect: (id: string) => void
  onChanged: () => void
}

export function ConversationList({ selectedId, onSelect, onChanged }: Props) {
  const [status, setStatus] = useState("open")
  const [assigned, setAssigned] = useState("all")
  const [searchInput, setSearchInput] = useState("")
  const [search, setSearch] = useState("")

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const { data, error, isLoading, size, setSize, isValidating } = useSWRInfinite<ConversationPage>(
    (index, previous: ConversationPage | null) => {
      if (previous && !previous.nextCursor) return null
      const params = new URLSearchParams()
      if (status !== "all") params.set("status", status)
      if (assigned !== "all") params.set("assigned", assigned)
      if (search) params.set("q", search)
      if (index > 0 && previous?.nextCursor) params.set("before", previous.nextCursor)
      return `/api/admin/support/conversations?${params}`
    },
    supportFetch,
    { refreshInterval: 30_000, onSuccess: onChanged },
  )

  const conversations = data?.flatMap((page) => page.conversations) ?? []
  const hasMore = Boolean(data?.[data.length - 1]?.nextCursor)

  return (
    <>
      <div className="flex flex-col gap-2 border-b p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search email, name, subject or EO- ref"
            aria-label="Search conversations"
            className="pl-8"
          />
        </div>
        <div className="flex gap-2">
          <div role="tablist" aria-label="Status" className="flex flex-1 rounded-md bg-muted p-0.5">
            {STATUS_FILTERS.map((filter) => (
              <button
                key={filter.value}
                type="button"
                role="tab"
                aria-selected={status === filter.value}
                onClick={() => setStatus(filter.value)}
                className={cn(
                  "flex-1 rounded px-1.5 py-1 text-xs font-medium transition-colors",
                  status === filter.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {filter.label}
              </button>
            ))}
          </div>
          <Select value={assigned} onValueChange={setAssigned}>
            <SelectTrigger className="h-8 w-28 text-xs" aria-label="Assignment filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Anyone</SelectItem>
              <SelectItem value="me">Mine</SelectItem>
              <SelectItem value="unassigned">Unassigned</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="flex justify-center p-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading conversations" />
          </div>
        ) : error ? (
          <p role="alert" className="p-4 text-sm text-destructive">
            {describeError(error)}
          </p>
        ) : conversations.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">No conversations match these filters.</p>
        ) : (
          <ul>
            {conversations.map((conversation) => {
              const unread = conversation.unreadCount > 0
              return (
                <li key={conversation.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(conversation.id)}
                    aria-current={conversation.id === selectedId ? "true" : undefined}
                    className={cn(
                      "flex w-full flex-col gap-1 border-b px-3 py-3 text-left transition-colors hover:bg-muted/60",
                      conversation.id === selectedId && "bg-muted",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={cn("truncate text-sm", unread ? "font-semibold" : "font-medium")}>
                        {conversation.customerName || conversation.customerEmail}
                      </span>
                      <time dateTime={conversation.lastMessageAt} className="shrink-0 text-xs text-muted-foreground">
                        {formatRelative(conversation.lastMessageAt)}
                      </time>
                    </div>
                    <span className={cn("truncate text-sm", unread ? "font-medium text-foreground" : "text-muted-foreground")}>
                      {conversation.subject}
                    </span>
                    <span className="line-clamp-1 text-xs text-muted-foreground">{conversation.lastMessagePreview}</span>
                    <div className="flex items-center gap-2 pt-0.5">
                      <StatusBadge status={conversation.status} />
                      {unread && (
                        <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                          {conversation.unreadCount}
                          <span className="sr-only"> unread</span>
                        </span>
                      )}
                      <span className="ml-auto truncate text-xs text-muted-foreground">
                        {conversation.assignedAdmin?.name ?? "Unassigned"}
                      </span>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {hasMore && (
          <div className="p-3">
            <Button variant="outline" size="sm" className="w-full" disabled={isValidating} onClick={() => setSize(size + 1)}>
              {isValidating ? "Loading…" : "Load older conversations"}
            </Button>
          </div>
        )}
      </div>
    </>
  )
}
