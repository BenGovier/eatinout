import type { NextRequest } from "next/server"
import { handleResolveTask } from "@/lib/national/merchant-management-handlers"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string }> }

export async function POST(req: NextRequest, { params }: Context) {
  const { id } = await params
  return handleResolveTask(req, id)
}
