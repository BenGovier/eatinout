import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { createInvitation, listInvitations } from "@/lib/admin/team"
import { readJson, requestOrigin, teamResponse } from "@/lib/admin/team-http"

export const dynamic = "force-dynamic"

export const GET = withAdminRoute(async (_req: Request) =>
  teamResponse(async () => ({ invitations: await listInvitations() })),
)

export const POST = withAdminRoute(async (req: Request) =>
  teamResponse(async () => {
    const body = await readJson(req)
    return await createInvitation(
      { email: body.email, roleKey: body.roleKey, permissions: body.permissions },
      requestOrigin(req),
    )
  }),
)
