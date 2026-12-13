import type React from "react"
import { AdminAccessDenied } from "@/components/admin/access-denied"
import { AdminClientLayout } from "@/components/admin/shell/admin-client-layout"
import { gateStaffPage } from "@/lib/admin/page-gate"

export const dynamic = "force-dynamic"

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const gate = await gateStaffPage("any_staff")

  if (gate.status === "blocked") {
    return (
      <main className="admin-theme flex min-h-dvh items-center justify-center bg-admin-workspace p-6 text-foreground">
        <AdminAccessDenied title={gate.title} message={gate.message} showHomeLink={false} />
      </main>
    )
  }

  const identity = gate.identity
  return (
    <AdminClientLayout
      staff={{
        userId: identity.userId,
        email: identity.email ?? "",
        firstName: identity.firstName,
        lastName: identity.lastName,
        roleName: identity.roleName,
        mode: identity.mode,
        isSharedAccount: identity.isSharedAccount,
        permissions: identity.permissions,
      }}
    >
      {children}
    </AdminClientLayout>
  )
}
