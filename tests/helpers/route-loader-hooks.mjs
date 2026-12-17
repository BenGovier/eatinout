// Node module hooks for loading Next.js route handlers in node:test without a bundler.
// Resolves the "@/" path alias and extensionless TypeScript imports, and replaces the
// Supabase service-role client with a stub so tests never reach a real database.
import { existsSync, statSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import path from "node:path"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const STUB_URL = new URL("./supabase-admin-stub.mjs", import.meta.url).href
const EXTENSIONS = [".ts", ".tsx", ".js", ".mjs"]

function resolveFile(base) {
  if (existsSync(base) && statSync(base).isFile()) return base
  for (const ext of EXTENSIONS) if (existsSync(base + ext)) return base + ext
  for (const ext of EXTENSIONS) {
    const index = path.join(base, "index" + ext)
    if (existsSync(index)) return index
  }
  return null
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "@/lib/supabase/admin") return { url: STUB_URL, shortCircuit: true }
  if (specifier === "next/server") return nextResolve("next/server.js", context)

  let candidate = null
  if (specifier.startsWith("@/")) {
    candidate = path.join(ROOT, specifier.slice(2))
  } else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    const parentPath = fileURLToPath(context.parentURL)
    if (!parentPath.includes(`${path.sep}node_modules${path.sep}`)) {
      candidate = path.resolve(path.dirname(parentPath), specifier)
    }
  }

  if (candidate) {
    const file = resolveFile(candidate)
    if (file) return { url: pathToFileURL(file).href, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
