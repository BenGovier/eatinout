import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { removeStaffAccess, updateStaffAccess } from "@/lib/admin/team"
import { readJson, teamResponse } from "@/lib/admin/team-http"

type Ctx = { params: Promise<{ userId: string }> }

export const PATCH = withAdminRoute(async (req: Request, { params }: Ctx) =>
  teamResponse(async () => {
    const { userId } = await params
    const body = await readJson(req)
    await updateStaffAccess(userId, { roleKey: body.roleKey, permissions: body.permissions })
  }),
)

export const DELETE = withAdminRoute(async (_req: Request, { params }: Ctx) =>
  teamResponse(async () => {
    const { userId } = await params
    await removeStaffAccess(userId)
  }),
)
