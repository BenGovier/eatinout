import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { setStaffStatus, TeamError } from "@/lib/admin/team"
import { readJson, teamResponse } from "@/lib/admin/team-http"

type Ctx = { params: Promise<{ userId: string }> }

export const POST = withAdminRoute(async (req: Request, { params }: Ctx) =>
  teamResponse(async () => {
    const { userId } = await params
    const { status } = await readJson(req)
    if (status !== "active" && status !== "suspended") throw new TeamError(400, "invalid_status", "Invalid status")
    await setStaffStatus(userId, status)
  }),
)
