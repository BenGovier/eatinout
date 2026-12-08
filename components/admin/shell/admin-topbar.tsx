"use client"

import { AdminAccountMenu } from "./admin-account-menu"
import { AdminBreadcrumbs } from "./admin-breadcrumbs"
import { AdminMobileNav } from "./admin-mobile-nav"

type AdminTopbarProps = {
  firstName?: string
  lastName?: string
  email: string
}

export function AdminTopbar({ firstName, lastName, email }: AdminTopbarProps) {
  return (
    <header className="sticky top-0 z-30 flex h-[var(--admin-topbar-height)] shrink-0 items-center gap-3 border-b bg-background px-[var(--admin-gutter)]">
      <AdminMobileNav />
      <AdminBreadcrumbs className="flex-1" />
      <AdminAccountMenu firstName={firstName} lastName={lastName} email={email} />
    </header>
  )
}
