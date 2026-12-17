// Must be imported after route-loader-hooks.mjs is registered so it shares the routes' guard module.
// Staff tables are reported as not yet migrated (legacy mode), and only the listed ids are live
// admins, so route tests still prove a valid token is checked against a real admin user record.
const { setGuardDepsForTesting } = await import("../../lib/admin/guard.ts")

export function useLegacyAdmins(ids = ["admin-1", "u1"]) {
  const admins = new Set(ids)
  setGuardDepsForTesting({
    schemaReady: async () => false,
    getUser: async (id) =>
      admins.has(id)
        ? { id, email: `${id}@example.com`, first_name: "Test", last_name: "Admin", role: "admin", is_deleted: false }
        : null,
    getStaff: async () => null,
    getSession: async () => null,
  })
}
