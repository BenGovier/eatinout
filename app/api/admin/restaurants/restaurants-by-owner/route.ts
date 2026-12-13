import { withAdminRoute } from "@/lib/admin/with-admin-route"
// /app/api/admin/restaurants-by-owner/route.ts

import { NextRequest, NextResponse } from "next/server";
import supabaseAdmin from "@/lib/supabase/admin";
import { requireAdminResponse } from "@/lib/admin-route-guard";

async function GET_handler(request: NextRequest) {
  const denied = await requireAdminResponse(request);
  if (denied) return denied;

  try {
    const url = new URL(request.url);
    const ownerId = url.searchParams.get("id");

    if (!ownerId) {
      return NextResponse.json({ message: "Missing owner ID" }, { status: 400 });
    }

    const quotedOwnerId = `"${ownerId.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    const { data: restaurantRows, error: restaurantsError } = await supabaseAdmin
      .from("restaurants")
      .select("id, name") // Select only necessary fields
      .or(`user_id.eq.${quotedOwnerId},associated_id.eq.${quotedOwnerId}`);
    if (restaurantsError) throw new Error(restaurantsError.message);
    const restaurants = (restaurantRows || []).map((r: any) => ({ _id: r.id, name: r.name }));

    return NextResponse.json({ success: true, restaurants });
  } catch (error: any) {
    console.error("Admin fetch error:", error);
    return NextResponse.json(
      { message: "Internal server error", error: error.message },
      { status: 500 }
    );
  }
}

export const GET = withAdminRoute(GET_handler)
