import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger"

const toneClasses: Record<StatusTone, { badge: string; dot: string }> = {
  neutral: { badge: "bg-muted text-muted-foreground ring-border", dot: "bg-muted-foreground" },
  info: { badge: "bg-admin-info-soft text-admin-info-foreground ring-admin-info/20", dot: "bg-admin-info" },
  success: {
    badge: "bg-admin-success-soft text-admin-success-foreground ring-admin-success/20",
    dot: "bg-admin-success",
  },
  warning: {
    badge: "bg-admin-warning-soft text-admin-warning-foreground ring-admin-warning/25",
    dot: "bg-admin-warning",
  },
  danger: { badge: "bg-admin-danger-soft text-admin-danger-foreground ring-admin-danger/20", dot: "bg-admin-danger" },
}

type StatusBadgeProps = {
  tone?: StatusTone
  dot?: boolean
  children: ReactNode
  className?: string
}

export function StatusBadge({ tone = "neutral", dot = true, children, className }: StatusBadgeProps) {
  const classes = toneClasses[tone]
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        classes.badge,
        className,
      )}
    >
      {dot ? <span aria-hidden className={cn("size-1.5 rounded-full", classes.dot)} /> : null}
      {children}
    </span>
  )
}
