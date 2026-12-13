import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { revokeInvitation } from "@/lib/admin/team"
import { teamResponse } from "@/lib/admin/team-http"

type Ctx = { params: Promise<{ id: string }> }

export const DELETE = withAdminRoute(async (_req: Request, { params }: Ctx) =>
  teamResponse(async () => {
    const { id } = await params
    await revokeInvitation(id)
  }),
)
