import type { ReactNode } from "react"
import Link from "next/link"
import { ArrowRight, CircleAlert, RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type SectionPanelProps = {
  id: string
  title: string
  description?: ReactNode
  href?: string
  hrefLabel?: string
  children: ReactNode
  className?: string
}

export function SectionPanel({ id, title, description, href, hrefLabel, children, className }: SectionPanelProps) {
  return (
    <section aria-labelledby={`${id}-title`} className={cn("flex flex-col gap-4", className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={`${id}-title`} className="text-balance text-base font-semibold tracking-tight text-foreground">
            {title}
          </h2>
          {description ? <p className="text-pretty text-sm leading-relaxed text-muted-foreground">{description}</p> : null}
        </div>
        {href ? (
          <Link
            href={href}
            className="inline-flex items-center gap-1 text-sm font-medium text-admin-info-foreground hover:underline"
          >
            {hrefLabel ?? "View all"}
            <ArrowRight aria-hidden className="size-3.5" />
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  )
}

export function Panel({ title, description, children, className, action }: {
  title?: string
  description?: ReactNode
  children: ReactNode
  className?: string
  action?: ReactNode
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-4 rounded-lg border bg-card p-4 text-card-foreground sm:p-5", className)}>
      {title ? (
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            {description ? <p className="text-xs leading-relaxed text-muted-foreground">{description}</p> : null}
          </div>
          {action}
        </div>
      ) : null}
      {children}
    </div>
  )
}

export function SectionError({ message, onRetry }: { message?: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-lg border border-admin-danger/20 bg-admin-danger-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-2">
        <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-admin-danger" />
        <p className="text-sm leading-relaxed text-admin-danger-foreground">
          {message ?? "This section is temporarily unavailable."} Figures are hidden rather than shown as zero.
        </p>
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onRetry} className="shrink-0 bg-card">
        <RotateCw aria-hidden className="size-3.5" />
        Retry
      </Button>
    </div>
  )
}

export function RankedList({
  items,
  emptyText,
  hrefFor,
}: {
  items: Array<{ id: string; label: string | null; secondary: string | null; claims: number }>
  emptyText: string
  hrefFor?: (id: string) => string | null
}) {
  if (items.length === 0) return <p className="py-2 text-sm text-muted-foreground">{emptyText}</p>
  const max = Math.max(...items.map((item) => item.claims), 1)
  return (
    <ol className="flex flex-col gap-3">
      {items.map((item, index) => {
        const href = hrefFor?.(item.id) ?? null
        const label = item.label ?? "Untitled"
        return (
          <li key={item.id} className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="w-4 shrink-0 text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                <div className="flex min-w-0 flex-col">
                  {href ? (
                    <Link href={href} className="truncate text-sm font-medium text-foreground hover:underline">
                      {label}
                    </Link>
                  ) : (
                    <span className="truncate text-sm font-medium text-foreground">{label}</span>
                  )}
                  {item.secondary ? <span className="truncate text-xs text-muted-foreground">{item.secondary}</span> : null}
                </div>
              </div>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{item.claims}</span>
            </div>
            <div className="ml-6 h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className="h-full rounded-full bg-primary/70" style={{ width: `${(item.claims / max) * 100}%` }} />
            </div>
          </li>
        )
      })}
    </ol>
  )
}
