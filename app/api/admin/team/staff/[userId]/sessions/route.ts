import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { listStaffSessions, revokeSessions, TeamError } from "@/lib/admin/team"
import { readJson, teamResponse } from "@/lib/admin/team-http"

type Ctx = { params: Promise<{ userId: string }> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const GET = withAdminRoute(async (_req: Request, { params }: Ctx) =>
  teamResponse(async () => {
    const { userId } = await params
    return { sessions: await listStaffSessions(userId) }
  }),
)

/** Revokes one session ({ sessionId }) or every session for this staff member (empty body). */
export const POST = withAdminRoute(async (req: Request, { params }: Ctx) =>
  teamResponse(async () => {
    const { userId } = await params
    const { sessionId } = await readJson(req)
    if (sessionId !== undefined && (typeof sessionId !== "string" || !UUID.test(sessionId))) {
      throw new TeamError(400, "invalid_session", "Invalid session")
    }
    await revokeSessions(userId, (sessionId as string | undefined) ?? null)
  }),
)
