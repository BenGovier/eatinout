// Stand-in for the service-role Supabase client. Any property access counts as a
// database touch and then throws, so a denied request that reaches the database is detectable.
export const dbAccess = { count: 0 }

export class DatabaseTouched extends Error {}

function handler() {
  return new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === "then") return undefined
      dbAccess.count += 1
      throw new DatabaseTouched(`database accessed via ${String(prop)}`)
    },
    apply() {
      dbAccess.count += 1
      throw new DatabaseTouched("database accessed")
    },
  })
}

export const supabaseAdmin = handler()
export default supabaseAdmin
