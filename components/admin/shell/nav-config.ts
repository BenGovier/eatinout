import {
  Building2,
  ChartLine,
  GalleryHorizontalEnd,
  Globe,
  Inbox,
  LayoutDashboard,
  ListChecks,
  MapPin,
  ReceiptText,
  ScanSearch,
  History,
  Shapes,
  SlidersHorizontal,
  Store,
  Tag,
  Ticket,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react"

export type AdminNavItem = {
  title: string
  href: string
  icon: LucideIcon
  /** Extra route prefixes that should mark this item as active. */
  matchPrefixes?: string[]
}

export type AdminNavGroup = {
  label: string
  items: AdminNavItem[]
}

/** Single source of truth for desktop sidebar, mobile menu and breadcrumbs. */
export const adminNavGroups: AdminNavGroup[] = [
  {
    label: "Workspace",
    items: [{ title: "Dashboard", href: "/admin/dashboard", icon: LayoutDashboard }],
  },
  {
    label: "Customers",
    items: [
      { title: "Customers", href: "/admin/users", icon: Users },
      { title: "Leads", href: "/admin/leads", icon: UserPlus },
      { title: "Support Inbox", href: "/admin/support", icon: Inbox },
    ],
  },
  {
    label: "Restaurants",
    items: [
      {
        title: "Restaurants",
        href: "/admin/restaurants",
        icon: Store,
        matchPrefixes: ["/admin/associated-restaurants"],
      },
      { title: "Areas", href: "/admin/areas", icon: MapPin },
      { title: "Categories", href: "/admin/categories", icon: Shapes },
      { title: "Tags", href: "/admin/tags", icon: Tag },
    ],
  },
  {
    label: "National Offers",
    items: [
      { title: "Brands", href: "/admin/national/brands", icon: Building2 },
      { title: "Performance", href: "/admin/national/performance", icon: ChartLine },
      { title: "Sources", href: "/admin/national/sources", icon: Globe },
      { title: "Discovery", href: "/admin/national/discovery", icon: ScanSearch },
      { title: "Approvals", href: "/admin/national/approvals", icon: ListChecks },
  { title: "Scan History", href: "/admin/national/scans", icon: History },
      { title: "Automation", href: "/admin/national/automation", icon: SlidersHorizontal },
    ],
  },
  {
    label: "Promotions",
    items: [
      { title: "Carousels", href: "/admin/carousels", icon: GalleryHorizontalEnd },
      { title: "Vouchers", href: "/admin/vouchers", icon: Ticket },
      { title: "Redeemed Offers", href: "/admin/redeemed-offer", icon: ReceiptText },
    ],
  },
]

function matchesPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

export type ActiveNavMatch = {
  group: AdminNavGroup
  item: AdminNavItem
  matchedPrefix: string
}

/** Returns the nav item whose route prefix is the longest match for the pathname. */
export function findActiveNavItem(pathname: string): ActiveNavMatch | null {
  let best: ActiveNavMatch | null = null
  for (const group of adminNavGroups) {
    for (const item of group.items) {
      for (const prefix of [item.href, ...(item.matchPrefixes ?? [])]) {
        if (matchesPrefix(pathname, prefix) && (!best || prefix.length > best.matchedPrefix.length)) {
          best = { group, item, matchedPrefix: prefix }
        }
      }
    }
  }
  return best
}

export type AdminCrumb = { label: string; href?: string }

const detailRouteLabels: Array<[RegExp, string]> = [
  [/^\/admin\/national\/brands\/[^/]+\/offers\/new$/, "New offer"],
  [/^\/admin\/national\/brands\/[^/]+\/offers\/[^/]+$/, "Offer"],
  [/^\/admin\/national\/brands\/[^/]+$/, "Brand details"],
  [/^\/admin\/restaurants\/edit\/[^/]+$/, "Edit restaurant"],
  [/^\/admin\/restaurants\/[^/]+$/, "Restaurant details"],
  [/^\/admin\/associated-restaurants\/[^/]+\/edit\/[^/]+$/, "Edit associated restaurant"],
  [/^\/admin\/associated-restaurants\/.+$/, "Associated restaurant"],
  [/^\/admin\/users\/[^/]+$/, "Customer details"],
]

const orphanRouteCrumbs: Record<string, AdminCrumb[]> = {
  "/admin/deals": [{ label: "Deals" }],
  "/admin/national/image-preview": [{ label: "National Offers" }, { label: "Image preview" }],
}

function humanize(segment: string) {
  const words = decodeURIComponent(segment).replace(/[-_]+/g, " ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function getAdminBreadcrumbs(pathname: string): AdminCrumb[] {
  const path = pathname.replace(/\/+$/, "") || "/admin"

  const orphan = orphanRouteCrumbs[path]
  if (orphan) return orphan

  const match = findActiveNavItem(path)
  if (!match) {
    const segments = path.split("/").filter(Boolean).slice(1)
    return segments.length ? [{ label: humanize(segments[segments.length - 1]) }] : [{ label: "Dashboard" }]
  }

  const crumbs: AdminCrumb[] = [{ label: match.group.label }]
  const isItemRoot = path === match.item.href

  if (isItemRoot) {
    crumbs.push({ label: match.item.title })
    return crumbs
  }

  crumbs.push({ label: match.item.title, href: match.item.href })
  const detail = detailRouteLabels.find(([pattern]) => pattern.test(path))
  crumbs.push({ label: detail ? detail[1] : "Details" })
  return crumbs
}
