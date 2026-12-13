"use client"

import { useState } from "react"
import { useSWRConfig } from "swr"
import { UserPlus } from "lucide-react"
import { PageHeader } from "@/components/admin/patterns/page-header"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ActivityTab } from "./activity-tab"
import { INVITATIONS_KEY, InvitationsTab } from "./invitations-tab"
import { StaffTab } from "./staff-tab"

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
          <Button onClick={() => setInviteOpen(true)}>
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
          <StaffTab
            inviteOpen={inviteOpen}
            onInviteClose={() => setInviteOpen(false)}
            onInvited={() => {
              void mutate(INVITATIONS_KEY)
              setTab("invitations")
            }}
          />
        </TabsContent>
        <TabsContent value="invitations">
          <InvitationsTab />
        </TabsContent>
        <TabsContent value="activity">
          <ActivityTab />
        </TabsContent>
      </Tabs>
    </div>
  )
}
