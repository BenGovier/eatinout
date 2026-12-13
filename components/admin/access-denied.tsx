import Link from "next/link"
import { ShieldAlert } from "lucide-react"

type AdminAccessDeniedProps = {
  title?: string
  message: string
  showHomeLink?: boolean
}

export function AdminAccessDenied({ title = "You don't have access to this area", message, showHomeLink = true }: AdminAccessDeniedProps) {
  return (
    <section
      aria-labelledby="admin-access-denied-title"
      className="mx-auto flex max-w-md flex-col items-center gap-4 rounded-lg border border-border bg-card px-6 py-12 text-center text-card-foreground"
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <ShieldAlert aria-hidden className="size-5" />
      </span>
      <div className="flex flex-col gap-1">
        <h1 id="admin-access-denied-title" className="text-balance text-lg font-semibold">
          {title}
        </h1>
        <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
          {message}. Ask a Super Admin if you need access.
        </p>
      </div>
      {showHomeLink ? (
        <Link
          href="/admin"
          className="rounded-md border border-border px-3 py-2 text-sm font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          Back to admin home
        </Link>
      ) : null}
    </section>
  )
}
