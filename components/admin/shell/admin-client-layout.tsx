"use client"

import type React from "react"
import { useEffect } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { Toaster } from "@/components/ui/sonner"
import { AdminShell } from "./admin-shell"
import { StaffProvider, type StaffSummary } from "./staff-context"

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})

export function AdminClientLayout({ staff, children }: { staff: StaffSummary; children: React.ReactNode }) {
  useEffect(() => {
    // Sync offer statuses on every admin page load (fire-and-forget)
    fetch("/api/admin/sync-offer-status", { method: "POST" }).catch(() => {})
  }, [])

  return (
    <QueryClientProvider client={queryClient}>
      <StaffProvider staff={staff}>
        <AdminShell user={{ firstName: staff.firstName, lastName: staff.lastName, email: staff.email }}>
          {children}
        </AdminShell>
        <Toaster position="top-right" richColors closeButton />
      </StaffProvider>
    </QueryClientProvider>
  )
}
