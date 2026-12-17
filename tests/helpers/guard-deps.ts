import type { GuardDeps } from "@/lib/admin/session"

type FakeUser = {
  id: string
  email: string | null
  first_name?: string | null
  last_name?: string | null
  role: string | null
  is_deleted?: boolean | null
}

/**
 * Guard lookups backed by in-memory users, with the staff tables not yet migrated (legacy mode),
 * so route tests keep checking that the token's user is still a live admin without a database.
 */
export function guardDepsFromUsers(users: () => FakeUser[]): GuardDeps {
  return {
    schemaReady: async () => false,
    getUser: async (id: string) => {
      const user = users().find((candidate) => String(candidate.id) === id)
      return user ? ({ first_name: null, last_name: null, is_deleted: false, ...user } as never) : null
    },
    getStaff: async () => null,
    getSession: async () => null,
  }
}

export function adminUser(id: string): FakeUser {
  return { id, email: `${id}@example.com`, first_name: "Test", last_name: "Admin", role: "admin", is_deleted: false }
}
