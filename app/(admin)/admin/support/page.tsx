import { Suspense } from "react"
import { Loader2 } from "lucide-react"
import { SupportInbox } from "@/components/admin/support/support-inbox"

export const metadata = {
  title: "Support Inbox | EatinOut Admin",
  robots: { index: false, follow: false },
}

export default function AdminSupportPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading support inbox" />
        </div>
      }
    >
      <SupportInbox />
    </Suspense>
  )
}
