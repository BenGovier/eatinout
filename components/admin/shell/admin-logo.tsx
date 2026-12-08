import Image from "next/image"
import Link from "next/link"
import { cn } from "@/lib/utils"

type AdminLogoProps = {
  collapsed?: boolean
  onNavigate?: () => void
  className?: string
}

/** The existing EatinOut brand assets: the white wordmark for the dark sidebar, the fork mark when collapsed. */
export function AdminLogo({ collapsed = false, onNavigate, className }: AdminLogoProps) {
  return (
    <Link
      href="/admin/dashboard"
      onClick={onNavigate}
      aria-label="EatinOut admin dashboard"
      className={cn(
        "flex items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-admin-sidebar-ring",
        className,
      )}
    >
      {collapsed ? (
        <Image src="/images/eatinouticon.webp" alt="" width={28} height={28} className="size-7" priority />
      ) : (
        <Image
          src="/images/prestonblog/eatinout-logo-white.png"
          alt=""
          width={1800}
          height={430}
          className="h-7 w-auto"
          priority
        />
      )}
    </Link>
  )
}
