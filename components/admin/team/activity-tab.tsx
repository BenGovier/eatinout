"use client"

import { useMemo, useState } from "react"
import useSWRInfinite from "swr/infinite"
import useSWR from "swr"
import { Download, History, Loader2 } from "lucide-react"
import { EmptyState } from "@/components/admin/patterns/empty-state"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ADMIN_MODULES } from "@/lib/admin/permissions"
import { formatDateTime, teamFetcher, type ActivityEntry, type StaffMember } from "./team-api"

type Page = { entries: ActivityEntry[]; nextBefore: number | null }

const ALL = "all"
const MODULE_OPTIONS = [...ADMIN_MODULES.map((m) => ({ key: m.key as string, label: m.label })), { key: "team", label: "Team & Permissions" }, { key: "auth", label: "Sign-in" }]

export function ActivityTab() {
  const [actor, setActor] = useState(ALL)
  const [module, setModule] = useState(ALL)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const { data: staffData } = useSWR<{ staff: StaffMember[] }>("/api/admin/team/staff", teamFetcher)

  const query = useMemo(() => {
    const params = new URLSearchParams()
    if (actor !== ALL) params.set("actor", actor)
    if (module !== ALL) params.set("module", module)
    if (from) params.set("from", from)
    if (to) params.set("to", to)
    return params
  }, [actor, module, from, to])

  const { data, error, isLoading, isValidating, size, setSize } = useSWRInfinite<Page>(
    (index, previous: Page | null) => {
      if (previous && previous.nextBefore === null) return null
      const params = new URLSearchParams(query)
      if (previous?.nextBefore) params.set("before", String(previous.nextBefore))
      return `/api/admin/team/activity?${params}`
    },
    teamFetcher,
  )

  const entries = data?.flatMap((page) => page.entries) ?? []
  const hasMore = data ? data[data.length - 1]?.nextBefore !== null : false
  const loadingMore = isValidating && data !== undefined && size > data.length

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
        <div className="flex flex-col gap-2 md:w-56">
          <Label htmlFor="activity-actor">Staff member</Label>
          <Select value={actor} onValueChange={setActor}>
            <SelectTrigger id="activity-actor" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Everyone</SelectItem>
              {(staffData?.staff ?? []).map((member) => (
                <SelectItem key={member.userId} value={member.userId}>
                  {member.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2 md:w-56">
          <Label htmlFor="activity-module">Module</Label>
          <Select value={module} onValueChange={setModule}>
            <SelectTrigger id="activity-module" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All modules</SelectItem>
              {MODULE_OPTIONS.map((option) => (
                <SelectItem key={option.key} value={option.key}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="activity-from">From</Label>
          <Input id="activity-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="activity-to">To</Label>
          <Input id="activity-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <Button variant="outline" asChild className="md:ml-auto">
          <a href={`/api/admin/team/activity/export?${query}`} download>
            <Download className="size-4" aria-hidden="true" />
            Export CSV
          </a>
        </Button>
      </div>

      {isLoading ? (
        <div className="flex h-48 items-center justify-center">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading activity" />
        </div>
      ) : error ? (
        <p className="py-8 text-sm text-destructive">{error.message}</p>
      ) : entries.length === 0 ? (
        <EmptyState icon={History} title="No activity found" description="Try widening the filters." />
      ) : (
        <>
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead className="hidden lg:table-cell">Target</TableHead>
                  <TableHead className="hidden md:table-cell">Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{formatDateTime(entry.created_at)}</TableCell>
                    <TableCell className="text-sm">{entry.actor_email ?? "Unknown"}</TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-mono text-xs text-foreground">{entry.action}</span>
                        {entry.path && <span className="font-mono text-xs text-muted-foreground">{entry.method} {entry.path}</span>}
                      </div>
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs text-muted-foreground lg:table-cell">{entry.target_id ?? ""}</TableCell>
                    <TableCell className="hidden text-sm md:table-cell">{entry.status_code ?? ""}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {hasMore && (
            <Button variant="outline" className="self-center" disabled={loadingMore} onClick={() => void setSize(size + 1)}>
              {loadingMore && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              Load more
            </Button>
          )}
        </>
      )}
    </div>
  )
}
