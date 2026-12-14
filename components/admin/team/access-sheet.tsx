"use client"

import { useState, type FormEvent } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { isRoleKey, presetPermissions } from "@/lib/admin/permissions"
import { AccessEditor, defaultAccess, toRequestBody, type AccessValue } from "./access-editor"
import { TeamApiError, teamRequest, type StaffMember } from "./team-api"

export type AccessSheetMode =
  | { kind: "invite" }
  | { kind: "approve"; member: StaffMember }
  | { kind: "edit"; member: StaffMember }

function errorMessage(error: unknown) {
  if (error instanceof TeamApiError) {
    if (error.status === 401) return "Your session has expired. Sign in again to continue."
    if (error.status === 403) return error.message || "Only a Super Admin can manage staff access."
    if (error.status >= 500 && error.message === "Something went wrong") return "The server couldn't complete this request. Try again shortly."
    return error.message
  }
  if (error instanceof TypeError) return "Couldn't reach the server. Check your connection and try again."
  return error instanceof Error ? error.message : "Something went wrong"
}

function initialAccess(mode: AccessSheetMode): AccessValue {
  if (mode.kind === "edit" && isRoleKey(mode.member.roleKey)) {
    return { roleKey: mode.member.roleKey, permissions: mode.member.permissions ?? presetPermissions(mode.member.roleKey) }
  }
  return defaultAccess()
}

const COPY = {
  invite: { title: "Invite staff member", description: "They'll get an email link to set up their account. Links expire after 7 days.", submit: "Send invitation" },
  approve: { title: "Approve administrator", description: "This existing admin account has no access until you approve it with a role.", submit: "Approve access" },
  edit: { title: "Edit access", description: "Changes apply on their next request.", submit: "Save changes" },
}

export function AccessSheet({
  mode,
  onClose,
  onSaved,
}: {
  mode: AccessSheetMode | null
  onClose: () => void
  onSaved: () => void
}) {
  return (
    <Sheet open={mode !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-lg">
        {mode && <AccessForm key={mode.kind + ("member" in mode ? mode.member.userId : "")} mode={mode} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  )
}

function AccessForm({ mode, onSaved }: { mode: AccessSheetMode; onSaved: () => void }) {
  const [access, setAccess] = useState<AccessValue>(() => initialAccess(mode))
  const [email, setEmail] = useState("")
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const copy = COPY[mode.kind]
  const member = "member" in mode ? mode.member : null

  async function submit(event: FormEvent) {
    event.preventDefault()
    setFormError(null)
    setSaving(true)
    try {
      const body = toRequestBody(access)
      if (mode.kind === "invite") {
        await teamRequest("POST", "/api/admin/team/invitations", { ...body, email })
        toast.success(`Invitation sent to ${email}`)
      } else {
        const id = encodeURIComponent(mode.member.userId)
        if (mode.kind === "approve") await teamRequest("POST", `/api/admin/team/staff/${id}/approve`, body)
        else await teamRequest("PATCH", `/api/admin/team/staff/${id}`, body)
        toast.success(mode.kind === "approve" ? "Access approved" : "Access updated")
      }
      onSaved()
    } catch (error) {
      const message = errorMessage(error)
      setFormError(message)
      toast.error(message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-1 flex-col">
      <SheetHeader className="border-b border-border">
        <SheetTitle>{copy.title}</SheetTitle>
        <SheetDescription>{member ? `${member.name}${member.email ? ` · ${member.email}` : ""}` : copy.description}</SheetDescription>
      </SheetHeader>
      <div className="flex flex-1 flex-col gap-6 p-4">
        {mode.kind === "invite" && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="invite-email">Work email</Label>
            <Input
              id="invite-email"
              type="email"
              required
              autoComplete="off"
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="name@eatinout.co.uk"
            />
          </div>
        )}
        {member?.isSharedAccount && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm leading-relaxed text-muted-foreground">
            This is the shared login. Keep it as Super Admin until every person has their own account, then suspend it.
          </p>
        )}
        <AccessEditor value={access} onChange={setAccess} disabled={saving} />
        {formError && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm leading-relaxed text-destructive">
            {formError}
          </p>
        )}
      </div>
      <SheetFooter className="border-t border-border">
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {copy.submit}
        </Button>
      </SheetFooter>
    </form>
  )
}
