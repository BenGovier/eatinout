"use client"

import useSWR from "swr"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { formatDateTime, teamFetcher, teamRequest, type StaffMember, type StaffSessionInfo } from "./team-api"

function describeAgent(agent: string | null) {
  if (!agent) return "Unknown device"
  const browser = /Edg\//.test(agent) ? "Edge" : /Chrome\//.test(agent) ? "Chrome" : /Firefox\//.test(agent) ? "Firefox" : /Safari\//.test(agent) ? "Safari" : "Browser"
  const os = /Windows/.test(agent) ? "Windows" : /Mac OS/.test(agent) ? "macOS" : /Android/.test(agent) ? "Android" : /iPhone|iPad/.test(agent) ? "iOS" : /Linux/.test(agent) ? "Linux" : ""
  return os ? `${browser} on ${os}` : browser
}

export function SessionsDialog({ member, onClose, onChanged }: { member: StaffMember | null; onClose: () => void; onChanged: () => void }) {
  const key = member ? `/api/admin/team/staff/${encodeURIComponent(member.userId)}/sessions` : null
  const { data, isLoading, mutate } = useSWR<{ sessions: StaffSessionInfo[] }>(key, teamFetcher)
  const active = (data?.sessions ?? []).filter((s) => !s.revoked_at && new Date(s.expires_at).getTime() > Date.now())

  async function revoke(sessionId?: string) {
    if (!key) return
    try {
      await teamRequest("POST", key, sessionId ? { sessionId } : {})
      toast.success(sessionId ? "Session signed out" : "All sessions signed out")
      await mutate()
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong")
    }
  }

  return (
    <Dialog open={member !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Active sessions</DialogTitle>
          <DialogDescription>{member?.name}. Sessions last 12 hours.</DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="flex h-24 items-center justify-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Loading sessions" />
          </div>
        ) : active.length === 0 ? (
          <p className="text-sm text-muted-foreground">No active sessions.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {active.map((session) => (
              <li key={session.id} className="flex items-center justify-between gap-4 px-3 py-2">
                <div className="flex flex-col">
                  <span className="text-sm text-foreground">{describeAgent(session.user_agent)}</span>
                  <span className="text-xs text-muted-foreground">
                    Started {formatDateTime(session.created_at)} · Last seen {formatDateTime(session.last_seen_at)}
                  </span>
                </div>
                <Button variant="outline" size="sm" onClick={() => void revoke(session.id)}>
                  Sign out
                </Button>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="destructive" disabled={active.length === 0} onClick={() => void revoke()}>
            Sign out everywhere
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
