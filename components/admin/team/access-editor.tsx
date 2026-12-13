"use client"

import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  ADMIN_CAPABILITIES,
  ADMIN_MODULES,
  ROLE_KEYS,
  ROLE_PRESETS,
  presetPermissions,
  type EffectivePermissions,
  type ModuleGroup,
  type PermissionLevel,
  type RoleKey,
} from "@/lib/admin/permissions"

export type AccessValue = { roleKey: RoleKey; permissions: EffectivePermissions }

export function defaultAccess(roleKey: RoleKey = "support_agent"): AccessValue {
  return { roleKey, permissions: presetPermissions(roleKey) }
}

const GROUPS: ModuleGroup[] = ["Workspace", "Customers", "Restaurants", "National Offers", "Promotions"]
const LEVEL_LABEL: Record<PermissionLevel, string> = { none: "No access", view: "View", manage: "Manage" }

export function toRequestBody(value: AccessValue) {
  return {
    roleKey: value.roleKey,
    permissions: { modules: value.permissions.modules, capabilities: value.permissions.capabilities },
  }
}

export function AccessEditor({
  value,
  onChange,
  disabled,
}: {
  value: AccessValue
  onChange: (value: AccessValue) => void
  disabled?: boolean
}) {
  const isSuper = value.roleKey === "super_admin"
  const locked = disabled || isSuper

  const setLevel = (key: (typeof ADMIN_MODULES)[number]["key"], level: PermissionLevel) =>
    onChange({
      ...value,
      permissions: { ...value.permissions, modules: { ...value.permissions.modules, [key]: level } },
    })

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Label htmlFor="staff-role">Role</Label>
        <Select
          value={value.roleKey}
          disabled={disabled}
          onValueChange={(next) => onChange(defaultAccess(next as RoleKey))}
        >
          <SelectTrigger id="staff-role" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLE_KEYS.map((key) => (
              <SelectItem key={key} value={key}>
                {ROLE_PRESETS[key].name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-sm leading-relaxed text-muted-foreground">{ROLE_PRESETS[value.roleKey].description}</p>
        {!isSuper && (
          <p className="text-sm leading-relaxed text-muted-foreground">
            Changing the role resets the modules below to that role&apos;s defaults. Adjust any module afterwards.
          </p>
        )}
      </div>

      <fieldset className="flex flex-col gap-4" disabled={locked}>
        <legend className="mb-2 text-sm font-medium text-foreground">Module access</legend>
        {GROUPS.map((group) => (
          <div key={group} className="flex flex-col gap-2">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{group}</p>
            <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
              {ADMIN_MODULES.filter((module) => module.group === group).map((module) => {
                const level = value.permissions.modules[module.key]
                return (
                  <li key={module.key} className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <span id={`module-${module.key}`} className="text-sm text-foreground">
                      {module.label}
                    </span>
                    <ToggleGroup
                      type="single"
                      size="sm"
                      variant="outline"
                      value={level}
                      disabled={locked}
                      aria-labelledby={`module-${module.key}`}
                      onValueChange={(next) => next && setLevel(module.key, next as PermissionLevel)}
                    >
                      {(["none", "view", "manage"] as const).map((option) => (
                        <ToggleGroupItem key={option} value={option} className="px-3 text-xs">
                          {LEVEL_LABEL[option]}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </fieldset>

      <fieldset className="flex flex-col gap-3" disabled={locked}>
        <legend className="mb-2 text-sm font-medium text-foreground">Sensitive actions</legend>
        {ADMIN_CAPABILITIES.map((capability) => (
          <div key={capability.key} className="flex items-start justify-between gap-4 rounded-md border border-border px-3 py-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`cap-${capability.key}`}>{capability.label}</Label>
              <p className="text-sm leading-relaxed text-muted-foreground">{capability.description}</p>
            </div>
            <Switch
              id={`cap-${capability.key}`}
              checked={value.permissions.capabilities[capability.key]}
              disabled={locked}
              onCheckedChange={(checked) =>
                onChange({
                  ...value,
                  permissions: {
                    ...value.permissions,
                    capabilities: { ...value.permissions.capabilities, [capability.key]: checked },
                  },
                })
              }
            />
          </div>
        ))}
        <p className="text-sm leading-relaxed text-muted-foreground">
          Only Super Admins can manage staff, permissions and the activity log.
        </p>
      </fieldset>
    </div>
  )
}
