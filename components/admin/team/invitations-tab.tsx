"use client"

import useSWR from "swr"
import { Loader2, MailPlus } from "lucide-react"
import { toast } from "sonner"
import { EmptyState } from "@/components/admin/patterns/empty-state"
import { StatusBadge } from "@/components/admin/patterns/status-badge"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDateTime, teamFetcher, teamRequest, type Invitation } from "./team-api"

export const INVITATIONS_KEY = "/api/admin/team/invitations"

export function InvitationsTab() {
  const { data, error, isLoading, mutate } = useSWR<{ invitations: Invitation[] }>(INVITATIONS_KEY, teamFetcher)

  async function act(invite: Invitation, action: "resend" | "revoke") {
    try {
      const url = `${INVITATIONS_KEY}/${encodeURIComponent(invite.id)}`
      if (action === "resend") await teamRequest("POST", `${url}/resend`)
      else await teamRequest("DELETE", url)
      toast.success(action === "resend" ? `Invitation resent to ${invite.email}` : "Invitation revoked")
      await mutate()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong")
    }
  }

  if (isLoading) {
    return (
      <div className="flex h-48 items-center justify-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading invitations" />
      </div>
    )
  }
  if (error) return <p className="py-8 text-sm text-destructive">{error.message}</p>

  const invitations = data?.invitations ?? []
  if (invitations.length === 0) {
    return <EmptyState icon={MailPlus} title="No pending invitations" description="Invitations you send appear here until they're accepted." />
  }

  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Email</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden md:table-cell">Last sent</TableHead>
            <TableHead className="text-right">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {invitations.map((invite) => (
            <TableRow key={invite.id}>
              <TableCell className="font-medium text-foreground">{invite.email}</TableCell>
              <TableCell className="text-sm">{invite.roleName}</TableCell>
              <TableCell>
                {invite.expired ? (
                  <StatusBadge tone="neutral">Expired</StatusBadge>
                ) : (
                  <StatusBadge tone="info">Expires {formatDateTime(invite.expiresAt)}</StatusBadge>
                )}
              </TableCell>
              <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                {formatDateTime(invite.lastSentAt)} ({invite.sendCount}x)
              </TableCell>
              <TableCell>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => void act(invite, "resend")}>
                    Resend
                  </Button>
                  <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void act(invite, "revoke")}>
                    Revoke
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
