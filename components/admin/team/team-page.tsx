"use client"

import { useState } from "react"
import { useSWRConfig } from "swr"
import { UserPlus } from "lucide-react"
import { PageHeader } from "@/components/admin/patterns/page-header"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AccessSheet } from "./access-sheet"
import { ActivityTab } from "./activity-tab"
import { INVITATIONS_KEY, InvitationsTab } from "./invitations-tab"
import { STAFF_KEY, StaffTab } from "./staff-tab"

export function TeamPage() {
  const [tab, setTab] = useState("staff")
  const [inviteOpen, setInviteOpen] = useState(false)
  const { mutate } = useSWRConfig()

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Team & Permissions"
        description="Give each person their own sign-in, choose what they can open, and review what they've done."
        actions={
          <Button onClick={() => setInviteOpen(true)} aria-haspopup="dialog" aria-expanded={inviteOpen}>
            <UserPlus className="size-4" aria-hidden="true" />
            Invite staff
          </Button>
        }
      />
      <Tabs value={tab} onValueChange={setTab} className="flex flex-col gap-4">
        <TabsList>
          <TabsTrigger value="staff">Staff</TabsTrigger>
          <TabsTrigger value="invitations">Invitations</TabsTrigger>
          <TabsTrigger value="activity">Activity log</TabsTrigger>
        </TabsList>
        <TabsContent value="staff">
          <StaffTab />
        </TabsContent>
        <TabsContent value="invitations">
          <InvitationsTab />
        </TabsContent>
        <TabsContent value="activity">
          <ActivityTab />
        </TabsContent>
      </Tabs>

      {/* Rendered at page level so it opens regardless of the active tab or the staff list's loading state. */}
      <AccessSheet
        mode={inviteOpen ? { kind: "invite" } : null}
        onClose={() => setInviteOpen(false)}
        onSaved={() => {
          setInviteOpen(false)
          void mutate(INVITATIONS_KEY)
          void mutate(STAFF_KEY)
          setTab("invitations")
        }}
      />
    </div>
  )
}
