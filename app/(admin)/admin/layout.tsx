'use client'

import type React from "react"
import { useRouter } from "next/navigation"
import { useEffect } from "react"
import { useAuth } from "@/context/auth-context"
import { Spinner } from "@/components/ui/spinner"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { AdminShell } from "@/components/admin/shell/admin-shell"

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter();
  const { user, authLoading } = useAuth();

  useEffect(() => {
    // Only check once auth loading is complete
    if (!authLoading) {
      // Check if user is admin
      if (!user || user.role !== "admin") {
        console.error("Unauthorized: Not an admin");
        router.push("/sign-in");
      } else {
        // Sync offer statuses on every admin page load (fire-and-forget)
        fetch("/api/admin/sync-offer-status", { method: "POST" }).catch(() => {});
      }
    }
  }, [authLoading, user, router]);

  // Show loading while checking authentication
  if (authLoading) {
    return <Spinner />;
  }

  // If not authenticated or not admin, show loading while redirecting
  if (!user || user.role !== "admin") {
    return <Spinner />;
  }

  return (
    <QueryClientProvider client={queryClient}>
      <AdminShell user={{ firstName: user.firstName, lastName: user.lastName, email: user.email }}>
        {children}
      </AdminShell>
    </QueryClientProvider>
  )
}
