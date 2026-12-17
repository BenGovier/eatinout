// lib/supabase/admin.ts
import { createClient, SupabaseClient } from "@supabase/supabase-js"

declare global {
  var supabaseAdmin: SupabaseClient | undefined
}

function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY")
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

function getAdminClient(): SupabaseClient {
  return globalThis.supabaseAdmin ?? (globalThis.supabaseAdmin = createAdminClient())
}

// Created on first use so importing this module never throws; a missing key still fails on the first query.
export const supabaseAdmin: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, key) {
    const client = getAdminClient() as unknown as Record<PropertyKey, unknown>
    const value = client[key]
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(client) : value
  },
})

export default supabaseAdmin
