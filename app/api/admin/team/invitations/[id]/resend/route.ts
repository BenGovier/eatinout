import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { resendInvitation } from "@/lib/admin/team"
import { requestOrigin, teamResponse } from "@/lib/admin/team-http"

type Ctx = { params: Promise<{ id: string }> }

export const POST = withAdminRoute(async (req: Request, { params }: Ctx) =>
  teamResponse(async () => {
    const { id } = await params
    await resendInvitation(id, requestOrigin(req))
  }),
)
