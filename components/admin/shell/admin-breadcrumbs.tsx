"use client"

import { Fragment } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { cn } from "@/lib/utils"
import { getAdminBreadcrumbs } from "./nav-config"

export function AdminBreadcrumbs({ className }: { className?: string }) {
  const pathname = usePathname() ?? ""
  const crumbs = getAdminBreadcrumbs(pathname)
  const lastIndex = crumbs.length - 1

  return (
    <Breadcrumb className={cn("min-w-0", className)}>
      <BreadcrumbList className="flex-nowrap gap-1.5 sm:gap-2">
        {crumbs.map((crumb, index) => {
          const isLast = index === lastIndex
          const hiddenOnMobile = !isLast && "hidden md:inline-flex"
          return (
            <Fragment key={`${crumb.label}-${index}`}>
              <BreadcrumbItem className={cn("min-w-0", hiddenOnMobile)}>
                {isLast ? (
                  <BreadcrumbPage className="truncate font-medium text-foreground">{crumb.label}</BreadcrumbPage>
                ) : crumb.href ? (
                  <BreadcrumbLink asChild>
                    <Link
                      href={crumb.href}
                      className="truncate rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {crumb.label}
                    </Link>
                  </BreadcrumbLink>
                ) : (
                  <span className="truncate text-muted-foreground">{crumb.label}</span>
                )}
              </BreadcrumbItem>
              {!isLast ? <BreadcrumbSeparator className="hidden md:inline-flex" /> : null}
            </Fragment>
          )
        })}
      </BreadcrumbList>
    </Breadcrumb>
  )
}
