import { NextResponse } from "next/server"
import { activityFromIdentity, adminRequestContext, logAdminActivity } from "./activity"
import { clientIp, hashIp } from "./db"
import { checkPolicy, failureResponse, forbiddenResponse, isSameOrigin, resolveStaffRequest } from "./guard"
import { isMutation, resolveApiPolicy } from "./route-policy"

type AnyRequest = Request

const VERBS: Record<string, string> = { POST: "create", PUT: "update", PATCH: "update", DELETE: "delete" }

async function targetIdFrom(ctx: unknown): Promise<string | null> {
  try {
    const params = await (ctx as { params?: unknown } | undefined)?.params
    if (!params || typeof params !== "object") return null
    const values = Object.values(params as Record<string, unknown>).filter((value) => typeof value === "string")
    return (values[values.length - 1] as string | undefined) ?? null
  } catch {
    return null
  }
}

/**
 * Wraps every admin API handler. Before the handler runs it requires an active, approved staff session and
 * the module permission for this path and method (unknown paths are Super Admin only). After a successful
 * change it writes one row to the staff activity log naming the responsible staff member.
 */
export function withAdminRoute<Req extends AnyRequest, Ctx>(
  handler: (req: Req, ctx: Ctx) => Promise<Response | undefined> | Response | undefined,
) {
  return async (req: Req, ctx?: Ctx): Promise<Response> => {
    const url = new URL(req.url)
    const method = req.method.toUpperCase()
    const policy = resolveApiPolicy(method, url.pathname, url.searchParams)

    // The support inbox API has its own error contract ({ error: code }) that its client relies on.
    const supportApi = url.pathname.startsWith("/api/admin/support")
    const supportError = (error: string, status: number) =>
      NextResponse.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } })

    const result = await resolveStaffRequest(req)
    if (!result.ok) {
      if (!supportApi) return failureResponse(result)
      if (result.status === 503) return supportError("auth_unavailable", 503)
      // Support has always answered customers (non-admin tokens) with 401, unlike other admin APIs.
      if (result.status === 401 || result.code === "not_admin_token") return supportError("unauthorized", 401)
      return supportError("forbidden", result.status)
    }
    const identity = result.identity

    const decision = checkPolicy(identity, policy)
    if (!decision.allowed) return supportApi ? supportError("forbidden", 403) : forbiddenResponse(decision.reason)

    if (isMutation(method) && !isSameOrigin(req)) {
      if (supportApi) return supportError("cross_origin_request", 403)
      return NextResponse.json({ success: false, message: "Forbidden - cross-site request" }, { status: 403 })
    }

    const ipHash = hashIp(clientIp(req.headers))
    const response =
      (await adminRequestContext.run({ identity, ipHash }, () => handler(req, ctx as Ctx))) ??
      NextResponse.json({ success: false, message: "No response" }, { status: 500 })

    const shouldLog = identity.mode === "staff" && (policy ? policy.log : isMutation(method))
    if (shouldLog && response.status < 400) {
      const moduleKey = policy?.target ?? "unmapped"
      const verb = policy?.capability === "exports" ? "export" : (VERBS[method] ?? "view")
      await logAdminActivity({
        ...activityFromIdentity(identity, ipHash),
        module: moduleKey,
        action: `${moduleKey}.${verb}`,
        method,
        path: policy?.template ?? url.pathname,
        targetId: await targetIdFrom(ctx),
        statusCode: response.status,
        details: policy?.capability ? { capability: policy.capability } : {},
      })
    }

    return response
  }
}
