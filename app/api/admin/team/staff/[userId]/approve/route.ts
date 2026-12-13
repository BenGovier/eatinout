import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { approveExistingAdmin } from "@/lib/admin/team"
import { readJson, teamResponse } from "@/lib/admin/team-http"

type Ctx = { params: Promise<{ userId: string }> }

export const POST = withAdminRoute(async (req: Request, { params }: Ctx) =>
  teamResponse(async () => {
    const { userId } = await params
    const body = await readJson(req)
    await approveExistingAdmin(userId, { roleKey: body.roleKey, permissions: body.permissions })
  }),
)
