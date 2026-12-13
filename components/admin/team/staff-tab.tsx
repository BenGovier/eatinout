"use client"

import { useState } from "react"
import useSWR from "swr"
import { Loader2, MoreHorizontal, Users } from "lucide-react"
import { toast } from "sonner"
import { EmptyState } from "@/components/admin/patterns/empty-state"
import { StatusBadge, type StatusTone } from "@/components/admin/patterns/status-badge"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { AccessSheet, type AccessSheetMode } from "./access-sheet"
import { SessionsDialog } from "./sessions-dialog"
import { formatDateTime, teamFetcher, teamRequest, type StaffMember } from "./team-api"

const STATUS: Record<StaffMember["status"], { label: string; tone: StatusTone }> = {
  active: { label: "Active", tone: "success" },
  awaiting_approval: { label: "Awaiting approval", tone: "warning" },
  suspended: { label: "Suspended", tone: "danger" },
}

type Confirm = { member: StaffMember; action: "suspend" | "reactivate" | "remove" }

const CONFIRM_COPY: Record<Confirm["action"], { title: string; body: string; cta: string }> = {
  suspend: { title: "Suspend access?", body: "They'll be signed out everywhere and can't sign in until reactivated.", cta: "Suspend" },
  reactivate: { title: "Reactivate access?", body: "They'll be able to sign in again with their existing permissions.", cta: "Reactivate" },
  remove: { title: "Remove staff access?", body: "Their sessions end and their staff record is deleted. Their account stays but can't open the admin portal.", cta: "Remove access" },
}

export function StaffTab({ inviteOpen, onInviteClose, onInvited }: { inviteOpen: boolean; onInviteClose: () => void; onInvited: () => void }) {
  const { data, error, isLoading, mutate } = useSWR<{ staff: StaffMember[] }>("/api/admin/team/staff", teamFetcher)
  const [sheet, setSheet] = useState<AccessSheetMode | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [sessionsFor, setSessionsFor] = useState<StaffMember | null>(null)
  const [busy, setBusy] = useState(false)

  const activeSheet: AccessSheetMode | null = inviteOpen ? { kind: "invite" } : sheet

  async function runConfirm() {
    if (!confirm) return
    setBusy(true)
    const id = encodeURIComponent(confirm.member.userId)
    try {
      if (confirm.action === "remove") await teamRequest("DELETE", `/api/admin/team/staff/${id}`)
      else
        await teamRequest("POST", `/api/admin/team/staff/${id}/status`, {
          status: confirm.action === "suspend" ? "suspended" : "active",
        })
      toast.success(CONFIRM_COPY[confirm.action].cta + " complete")
      setConfirm(null)
      await mutate()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong")
    } finally {
      setBusy(false)
    }
  }

  if (isLoading) {
    return (
      <div className="flex h-48 items-center justify-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading staff" />
      </div>
    )
  }
  if (error) return <p className="py-8 text-sm text-destructive">{error.message}</p>

  const staff = data?.staff ?? []

  return (
    <>
      {staff.length === 0 ? (
        <EmptyState icon={Users} title="No staff yet" description="Invite your first team member to get started." />
      ) : (
        <div className="overflow-x-auto rounded-md border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Staff member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Last sign-in</TableHead>
                <TableHead className="hidden md:table-cell">Sessions</TableHead>
                <TableHead className="w-12">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {staff.map((member) => (
                <TableRow key={member.userId}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium text-foreground">
                        {member.name}
                        {member.isYou && <span className="ml-2 text-xs font-normal text-muted-foreground">(you)</span>}
                        {member.isSharedAccount && <span className="ml-2 text-xs font-normal text-muted-foreground">(shared login)</span>}
                      </span>
                      <span className="text-sm text-muted-foreground">{member.email ?? "No email"}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-sm">{member.roleName}</TableCell>
                  <TableCell>
                    <StatusBadge tone={STATUS[member.status].tone}>{STATUS[member.status].label}</StatusBadge>
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground md:table-cell">{formatDateTime(member.lastLoginAt)}</TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground md:table-cell">{member.activeSessions}</TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`Actions for ${member.name}`}>
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {member.status === "awaiting_approval" ? (
                          <DropdownMenuItem onSelect={() => setSheet({ kind: "approve", member })}>Approve access</DropdownMenuItem>
                        ) : (
                          <>
                            <DropdownMenuItem onSelect={() => setSheet({ kind: "edit", member })}>Edit access</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setSessionsFor(member)}>Sessions</DropdownMenuItem>
                            {!member.isYou && (
                              <>
                                <DropdownMenuSeparator />
                                {member.status === "active" ? (
                                  <DropdownMenuItem onSelect={() => setConfirm({ member, action: "suspend" })}>Suspend</DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem onSelect={() => setConfirm({ member, action: "reactivate" })}>Reactivate</DropdownMenuItem>
                                )}
                                <DropdownMenuItem
                                  className="text-destructive focus:text-destructive"
                                  onSelect={() => setConfirm({ member, action: "remove" })}
                                >
                                  Remove access
                                </DropdownMenuItem>
                              </>
                            )}
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <AccessSheet
        mode={activeSheet}
        onClose={() => (inviteOpen ? onInviteClose() : setSheet(null))}
        onSaved={() => {
          if (inviteOpen) {
            onInviteClose()
            onInvited()
          } else setSheet(null)
          void mutate()
        }}
      />

      <SessionsDialog member={sessionsFor} onClose={() => setSessionsFor(null)} onChanged={() => void mutate()} />

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && !busy && setConfirm(null)}>
        <AlertDialogContent>
          {confirm && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{CONFIRM_COPY[confirm.action].title}</AlertDialogTitle>
                <AlertDialogDescription>
                  {confirm.member.name}: {CONFIRM_COPY[confirm.action].body}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  disabled={busy}
                  onClick={(event) => {
                    event.preventDefault()
                    void runConfirm()
                  }}
                >
                  {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  {CONFIRM_COPY[confirm.action].cta}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
