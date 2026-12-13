import type { CapabilityKey, ModuleKey, PermissionLevel } from "./permissions"

/**
 * Maps every admin API path and page path to the module that owns it.
 * "team" means Super Admin only. "any_staff" means any active staff member (for /me and background sync).
 */
export type PolicyTarget = ModuleKey | "team" | "any_staff"

export type RoutePolicy = {
  target: PolicyTarget
  level: Exclude<PermissionLevel, "none">
  capability?: CapabilityKey
  /** Whether a successful call is written to the staff activity log. */
  log: boolean
  /** Stable, id-free path used as the activity action label. */
  template: string
}

type Rule = {
  pattern: RegExp
  target: PolicyTarget
  /** Per-method overrides of the default level (GET/HEAD view, everything else manage). */
  level?: Partial<Record<string, Exclude<PermissionLevel, "none">>>
  capability?: (method: string, search: URLSearchParams) => CapabilityKey | undefined
  log?: boolean
}

const API_RULES: Rule[] = [
  { pattern: /^\/api\/admin\/me$/, target: "any_staff", log: false },
  { pattern: /^\/api\/admin\/sync-offer-status$/, target: "any_staff", level: { POST: "view" }, log: false },

  {
    pattern: /^\/api\/admin\/team\/activity\/export$/,
    target: "team",
    capability: () => "exports",
    log: true,
  },
  // Team handlers write their own, more detailed activity rows (before/after role, invited email).
  { pattern: /^\/api\/admin\/team(\/.*)?$/, target: "team", log: false },

  { pattern: /^\/api\/admin\/dashboard$/, target: "dashboard" },
  { pattern: /^\/api\/admin\/insights\/[^/]+$/, target: "dashboard" },

  // Making someone an administrator, or demoting one, is a staff privilege change.
  { pattern: /^\/api\/admin\/users\/[^/]+\/role$/, target: "team" },
  {
    pattern: /^\/api\/admin\/users\/[^/]+\/subscription$/,
    target: "customers",
    capability: () => "refunds",
  },
  {
    pattern: /^\/api\/admin\/users(\/[^/]+)?$/,
    target: "customers",
    capability: (method, search) => (method === "GET" && search.get("export") === "true" ? "exports" : undefined),
  },
  { pattern: /^\/api\/admin\/leads$/, target: "leads" },
  { pattern: /^\/api\/admin\/support(\/.*)?$/, target: "support" },

  { pattern: /^\/api\/admin\/restaurants(\/.*)?$/, target: "restaurants" },
  { pattern: /^\/api\/admin\/areas(\/.*)?$/, target: "areas" },
  { pattern: /^\/api\/admin\/categories(\/.*)?$/, target: "categories" },
  { pattern: /^\/api\/admin\/(new-tags|tags)(\/.*)?$/, target: "tags" },
  { pattern: /^\/api\/admin\/offers(\/.*)?$/, target: "deals" },

  { pattern: /^\/api\/admin\/national\/brands(\/.*)?$/, target: "national_brands" },
  { pattern: /^\/api\/admin\/national\/(automation|sources)(\/.*)?$/, target: "national_automation" },
  { pattern: /^\/api\/admin\/national\/(review|tasks|classification)(\/.*)?$/, target: "national_review" },
  { pattern: /^\/api\/admin\/national\/(performance|sharing)(\/.*)?$/, target: "national_performance" },

  { pattern: /^\/api\/admin\/carousels(\/.*)?$/, target: "carousels" },
  { pattern: /^\/api\/admin\/vouchers(\/.*)?$/, target: "vouchers" },
  { pattern: /^\/api\/admin\/redeemed-offers(\/.*)?$/, target: "redemptions" },

  // Restaurant offer routes that administrators can also call.
  { pattern: /^\/api\/restaurant\/offers\/[^/]+\/(status|assignarea)$/, target: "deals" },
]

const PAGE_RULES: Array<{ pattern: RegExp; target: PolicyTarget }> = [
  { pattern: /^\/admin\/team(\/.*)?$/, target: "team" },
  { pattern: /^\/admin(\/dashboard)?$/, target: "dashboard" },
  { pattern: /^\/admin\/users(\/.*)?$/, target: "customers" },
  { pattern: /^\/admin\/leads(\/.*)?$/, target: "leads" },
  { pattern: /^\/admin\/support(\/.*)?$/, target: "support" },
  { pattern: /^\/admin\/(restaurants|associated-restaurants)(\/.*)?$/, target: "restaurants" },
  { pattern: /^\/admin\/areas(\/.*)?$/, target: "areas" },
  { pattern: /^\/admin\/categories(\/.*)?$/, target: "categories" },
  { pattern: /^\/admin\/tags(\/.*)?$/, target: "tags" },
  { pattern: /^\/admin\/deals(\/.*)?$/, target: "deals" },
  { pattern: /^\/admin\/national\/review(\/.*)?$/, target: "national_review" },
  { pattern: /^\/admin\/national\/(brands|image-preview)(\/.*)?$/, target: "national_brands" },
  { pattern: /^\/admin\/national\/performance(\/.*)?$/, target: "national_performance" },
  {
    pattern: /^\/admin\/national\/(automation|discovery|scans|sources|approvals)(\/.*)?$/,
    target: "national_automation",
  },
  { pattern: /^\/admin\/carousels(\/.*)?$/, target: "carousels" },
  { pattern: /^\/admin\/vouchers(\/.*)?$/, target: "vouchers" },
  { pattern: /^\/admin\/redeemed-offer(\/.*)?$/, target: "redemptions" },
]

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

export function isMutation(method: string) {
  return !READ_METHODS.has(method.toUpperCase())
}

/** Replaces id-like path segments so activity rows group by endpoint rather than by record. */
export function templatePath(pathname: string): string {
  return pathname
    .split("/")
    .map((segment) =>
      /^[0-9a-f]{24}$/i.test(segment) ||
      /^[0-9a-f-]{32,36}$/i.test(segment) ||
      /^\d+$/.test(segment) ||
      /^test-id$/.test(segment)
        ? ":id"
        : segment,
    )
    .join("/")
}

/** Returns null for paths no rule covers. Callers must fail closed (Super Admin only) for those. */
export function resolveApiPolicy(method: string, pathname: string, search = new URLSearchParams()): RoutePolicy | null {
  const upper = method.toUpperCase()
  const path = pathname.replace(/\/+$/, "") || "/"
  const rule = API_RULES.find((candidate) => candidate.pattern.test(path))
  if (!rule) return null
  const level = rule.level?.[upper] ?? (READ_METHODS.has(upper) ? "view" : "manage")
  const capability = rule.capability?.(upper, search)
  const log = rule.log ?? (isMutation(upper) || Boolean(capability))
  return { target: rule.target, level, capability, log, template: templatePath(path) }
}

export function resolvePagePolicy(pathname: string): PolicyTarget | null {
  const path = pathname.replace(/\/+$/, "") || "/"
  return PAGE_RULES.find((rule) => rule.pattern.test(path))?.target ?? null
}
