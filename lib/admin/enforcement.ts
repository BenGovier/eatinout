import { db, StaffSchemaError, type StaffRow } from "./db"

/**
 * True once mandatory email-code enforcement has been activated with
 * supabase/scripts/20261219120000_admin_staff_accounts_activate_enforcement.sql.
 * Any read failure is treated as active so the password-only bootstrap fails closed.
 */
export async function isEnforcementActive(): Promise<boolean> {
  const { data, error } = await db()
    .from("admin_security_settings")
    .select("enforcement_activated_at")
    .eq("id", true)
    .maybeSingle()
  if (error) throw new StaffSchemaError(error.message)
  if (!data) return true
  return Boolean((data as { enforcement_activated_at: string | null }).enforcement_activated_at)
}

export async function isEnforcementActiveSafe(): Promise<boolean> {
  try {
    return await isEnforcementActive()
  } catch {
    return true
  }
}

/**
 * Only the seeded shared account, while active and before enforcement, may sign in with its password alone.
 * Its mailbox does not exist, so this is the single route to inviting the named Super Admins.
 */
export function allowsBootstrapSignIn(staff: Pick<StaffRow, "is_shared_account" | "status">, enforcementActive: boolean) {
  return staff.is_shared_account === true && staff.status === "active" && !enforcementActive
}
