import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { listStaff } from "@/lib/admin/team"
import { teamResponse } from "@/lib/admin/team-http"

export const dynamic = "force-dynamic"

export const GET = withAdminRoute(async (_req: Request) => teamResponse(async () => ({ staff: await listStaff() })))
