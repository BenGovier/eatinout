import { NextResponse } from "next/server";
import { logAdminActivity } from "@/lib/admin/activity";
import { clientIp, hashIp, isStaffSchemaReady, revokeStaffSession } from "@/lib/admin/db";
import { STAFF_MFA_COOKIE, peekSessionId } from "@/lib/admin/session";

export async function POST(req: any) {
  try {
    // Ends the server-side staff session too, so a copied token stops working immediately.
    const staff = peekSessionId(req.cookies?.get?.("auth_token")?.value);
    if (staff && (await isStaffSchemaReady().catch(() => false))) {
      try {
        await revokeStaffSession(staff.sessionId, "signed_out", staff.userId);
        await logAdminActivity({
          actorUserId: staff.userId,
          actorEmail: null,
          sessionId: staff.sessionId,
          ipHash: hashIp(clientIp(req.headers)),
          module: "auth",
          action: "auth.sign_out",
        });
      } catch (error) {
        console.error("Staff session revoke failed:", error instanceof Error ? error.message : "unknown");
      }
    }

    // Create response
    const response = NextResponse.json({
      message: "Logged out successfully",
    });

    // Clear auth cookie
    response.cookies.set({
      name: "auth_token",
      value: "",
      path: "/",
      maxAge: 0,
    });

    // Clear user role cookie
    response.cookies.set({
      name: "user_role",
      value: "",
      path: "/",
      maxAge: 0,
    });

    response.cookies.set({ name: STAFF_MFA_COOKIE, value: "", path: "/", maxAge: 0 });

    return response;
  } catch (error) {
    console.error("Logout error:", error);
    return NextResponse.json(
      { message: "An error occurred during logout" },
      { status: 500 }
    );
  }
}
