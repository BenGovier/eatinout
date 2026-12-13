import type { ReactNode } from "react"
import { gateStaffPage } from "@/lib/admin/page-gate"
import type { PolicyTarget } from "@/lib/admin/route-policy"
import { AdminAccessDenied } from "./access-denied"

/** Rendered by each module's server layout, so every module visit is checked on the server. */
export async function ModuleGate({ module, children }: { module: PolicyTarget; children: ReactNode }) {
  const gate = await gateStaffPage(module)
  if (gate.status === "allowed") return <>{children}</>
  if (gate.status === "blocked") return <AdminAccessDenied title={gate.title} message={gate.message} showHomeLink={false} />
  return <AdminAccessDenied message={gate.reason} />
}
