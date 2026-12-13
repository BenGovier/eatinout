/**
 * Staff permission model. Pure and dependency-free so it can be shared by the server guard,
 * the Team module API and the admin navigation.
 */

export const PERMISSION_LEVELS = ["none", "view", "manage"] as const
export type PermissionLevel = (typeof PERMISSION_LEVELS)[number]

export type ModuleGroup = "Workspace" | "Customers" | "Restaurants" | "National Offers" | "Promotions"

export const ADMIN_MODULES = [
  { key: "dashboard", label: "Dashboard", group: "Workspace" },
  { key: "customers", label: "Customers", group: "Customers" },
  { key: "leads", label: "Leads", group: "Customers" },
  { key: "support", label: "Support Inbox", group: "Customers" },
  { key: "restaurants", label: "Restaurants", group: "Restaurants" },
  { key: "areas", label: "Areas", group: "Restaurants" },
  { key: "categories", label: "Categories", group: "Restaurants" },
  { key: "tags", label: "Tags", group: "Restaurants" },
  { key: "deals", label: "Deals", group: "Restaurants" },
  { key: "national_review", label: "National review", group: "National Offers" },
  { key: "national_brands", label: "National brands & offers", group: "National Offers" },
  { key: "national_performance", label: "National performance", group: "National Offers" },
  { key: "national_automation", label: "National discovery & automation", group: "National Offers" },
  { key: "carousels", label: "Carousels", group: "Promotions" },
  { key: "vouchers", label: "Vouchers", group: "Promotions" },
  { key: "redemptions", label: "Redeemed offers", group: "Promotions" },
] as const satisfies ReadonlyArray<{ key: string; label: string; group: ModuleGroup }>

export type ModuleKey = (typeof ADMIN_MODULES)[number]["key"]
export const MODULE_KEYS = ADMIN_MODULES.map((module) => module.key) as ModuleKey[]

/** Sensitive actions granted separately from module levels. Staff privilege changes are Super Admin only. */
export const ADMIN_CAPABILITIES = [
  {
    key: "refunds",
    label: "Refunds & subscription changes",
    description: "Change a customer's subscription status or issue refunds.",
  },
  {
    key: "exports",
    label: "Data exports",
    description: "Download customer, restaurant and activity data.",
  },
] as const

export type CapabilityKey = (typeof ADMIN_CAPABILITIES)[number]["key"]
export const CAPABILITY_KEYS = ADMIN_CAPABILITIES.map((capability) => capability.key) as CapabilityKey[]

export type ModulePermissions = Record<ModuleKey, PermissionLevel>
export type CapabilityPermissions = Record<CapabilityKey, boolean>

export type EffectivePermissions = {
  isSuperAdmin: boolean
  modules: ModulePermissions
  capabilities: CapabilityPermissions
}

/** What is stored per staff member on top of their role preset. */
export type PermissionOverrides = {
  modules?: Partial<Record<ModuleKey, PermissionLevel>>
  capabilities?: Partial<Record<CapabilityKey, boolean>>
}

export const ROLE_KEYS = [
  "super_admin",
  "operations_manager",
  "national_offers",
  "support_agent",
  "analyst",
  "custom",
] as const
export type RoleKey = (typeof ROLE_KEYS)[number]

type RolePreset = {
  key: RoleKey
  name: string
  description: string
  manage: ModuleKey[]
  view: ModuleKey[]
  capabilities: CapabilityKey[]
}

const ALL_MODULES = [...MODULE_KEYS]

export const ROLE_PRESETS: Record<RoleKey, RolePreset> = {
  super_admin: {
    key: "super_admin",
    name: "Super Admin",
    description: "Full access, including staff, permissions and the activity log.",
    manage: ALL_MODULES,
    view: [],
    capabilities: [...CAPABILITY_KEYS],
  },
  operations_manager: {
    key: "operations_manager",
    name: "Operations Manager",
    description: "Runs restaurants, deals and promotions day to day.",
    manage: ["restaurants", "deals", "vouchers", "areas", "categories", "tags", "carousels", "leads"],
    view: ["dashboard", "redemptions", "customers"],
    capabilities: [],
  },
  national_offers: {
    key: "national_offers",
    name: "National Offers",
    description: "Manages national brands, offers, review and automation.",
    manage: ["national_brands", "national_automation", "national_review"],
    view: ["national_performance", "dashboard"],
    capabilities: [],
  },
  support_agent: {
    key: "support_agent",
    name: "Support Agent",
    description: "Answers the support inbox and looks up customers.",
    manage: ["support"],
    view: ["customers", "redemptions"],
    capabilities: [],
  },
  analyst: {
    key: "analyst",
    name: "Analyst",
    description: "Read-only access to reporting.",
    manage: [],
    view: ["dashboard", "national_performance", "redemptions"],
    capabilities: [],
  },
  custom: {
    key: "custom",
    name: "Custom",
    description: "No access by default. Grant each module individually.",
    manage: [],
    view: [],
    capabilities: [],
  },
}

export function isRoleKey(value: unknown): value is RoleKey {
  return typeof value === "string" && (ROLE_KEYS as readonly string[]).includes(value)
}
export function isModuleKey(value: unknown): value is ModuleKey {
  return typeof value === "string" && (MODULE_KEYS as string[]).includes(value)
}
export function isCapabilityKey(value: unknown): value is CapabilityKey {
  return typeof value === "string" && (CAPABILITY_KEYS as string[]).includes(value)
}
export function isPermissionLevel(value: unknown): value is PermissionLevel {
  return typeof value === "string" && (PERMISSION_LEVELS as readonly string[]).includes(value)
}

const LEVEL_RANK: Record<PermissionLevel, number> = { none: 0, view: 1, manage: 2 }

export function roleName(roleKey: string): string {
  return isRoleKey(roleKey) ? ROLE_PRESETS[roleKey].name : "Unknown role"
}

export function presetPermissions(roleKey: RoleKey): EffectivePermissions {
  const preset = ROLE_PRESETS[roleKey]
  const modules = Object.fromEntries(MODULE_KEYS.map((key) => [key, "none"])) as ModulePermissions
  for (const key of preset.view) modules[key] = "view"
  for (const key of preset.manage) modules[key] = "manage"
  const capabilities = Object.fromEntries(
    CAPABILITY_KEYS.map((key) => [key, preset.capabilities.includes(key)]),
  ) as CapabilityPermissions
  return { isSuperAdmin: roleKey === "super_admin", modules, capabilities }
}

export function fullPermissions(): EffectivePermissions {
  return presetPermissions("super_admin")
}

export function noPermissions(): EffectivePermissions {
  return presetPermissions("custom")
}

/**
 * Validates untrusted overrides (request bodies, jsonb read back from the database) and drops
 * anything unknown, so a malformed value can only ever reduce access to the role preset.
 */
export function sanitizeOverrides(raw: unknown): PermissionOverrides {
  const result: PermissionOverrides = {}
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result
  const source = raw as Record<string, unknown>

  if (source.modules && typeof source.modules === "object" && !Array.isArray(source.modules)) {
    const modules: Partial<Record<ModuleKey, PermissionLevel>> = {}
    for (const [key, level] of Object.entries(source.modules as Record<string, unknown>)) {
      if (isModuleKey(key) && isPermissionLevel(level)) modules[key] = level
    }
    if (Object.keys(modules).length) result.modules = modules
  }

  if (source.capabilities && typeof source.capabilities === "object" && !Array.isArray(source.capabilities)) {
    const capabilities: Partial<Record<CapabilityKey, boolean>> = {}
    for (const [key, value] of Object.entries(source.capabilities as Record<string, unknown>)) {
      if (isCapabilityKey(key) && typeof value === "boolean") capabilities[key] = value
    }
    if (Object.keys(capabilities).length) result.capabilities = capabilities
  }

  return result
}

/** Role preset, then per-person overrides. Super Admin always has everything and ignores overrides. */
export function resolvePermissions(roleKey: unknown, overrides: unknown): EffectivePermissions {
  if (!isRoleKey(roleKey)) return noPermissions()
  if (roleKey === "super_admin") return fullPermissions()

  const effective = presetPermissions(roleKey)
  const clean = sanitizeOverrides(overrides)
  for (const [key, level] of Object.entries(clean.modules ?? {})) effective.modules[key as ModuleKey] = level
  for (const [key, value] of Object.entries(clean.capabilities ?? {})) {
    effective.capabilities[key as CapabilityKey] = value
  }
  return effective
}

/** Keeps only the values that differ from the role preset, so changing a role later behaves predictably. */
export function diffFromPreset(roleKey: RoleKey, desired: EffectivePermissions): PermissionOverrides {
  if (roleKey === "super_admin") return {}
  const preset = presetPermissions(roleKey)
  const overrides: PermissionOverrides = {}
  for (const key of MODULE_KEYS) {
    if (desired.modules[key] !== preset.modules[key]) {
      overrides.modules = { ...overrides.modules, [key]: desired.modules[key] }
    }
  }
  for (const key of CAPABILITY_KEYS) {
    if (desired.capabilities[key] !== preset.capabilities[key]) {
      overrides.capabilities = { ...overrides.capabilities, [key]: desired.capabilities[key] }
    }
  }
  return overrides
}

export function hasModuleAccess(
  permissions: EffectivePermissions,
  module: ModuleKey,
  level: Exclude<PermissionLevel, "none">,
): boolean {
  if (permissions.isSuperAdmin) return true
  return LEVEL_RANK[permissions.modules[module] ?? "none"] >= LEVEL_RANK[level]
}

export function hasCapability(permissions: EffectivePermissions, capability: CapabilityKey): boolean {
  return permissions.isSuperAdmin || permissions.capabilities[capability] === true
}

export function firstAccessibleModule(permissions: EffectivePermissions): ModuleKey | null {
  return MODULE_KEYS.find((key) => hasModuleAccess(permissions, key, "view")) ?? null
}
