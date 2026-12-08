import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

type StatCardProps = {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: LucideIcon
  className?: string
}

export function StatCard({ label, value, hint, icon: Icon, className }: StatCardProps) {
  return (
    <div className={cn("flex flex-col gap-3 rounded-lg border bg-card p-5 text-card-foreground shadow-sm", className)}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        {Icon ? (
          <span className="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <Icon aria-hidden className="size-4" />
          </span>
        ) : null}
      </div>
      <p className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">{value}</p>
      {hint ? <div className="text-sm text-muted-foreground">{hint}</div> : null}
    </div>
  )
}
