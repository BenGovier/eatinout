// api/auth/verify-token/route.ts
import { NextResponse } from "next/server";
import jwt from "jsonwebtoken";
import { cookies } from "next/headers";
import supabaseAdmin from "@/lib/supabase/admin";
import { liveGuardDeps } from "@/lib/admin/guard";
import { resolveStaffToken } from "@/lib/admin/session";

const JWT_SECRET = process.env.JWT_SECRET as string;

// 401 means the credentials are definitively invalid; 503 means verification
// could not be completed and the client must not treat the customer as signed out.
function unauthenticated(error: string) {
  return NextResponse.json({ success: false, error }, { status: 401 });
}

function verificationUnavailable() {
  return NextResponse.json(
    { success: false, retryable: true, error: "Unable to verify token. Please try again." },
    { status: 503 }
  );
}

export async function POST(request: Request) {
  try {
    // Retrieve the token directly from cookies
    const cookieStore: any = await cookies();
    const token = cookieStore.get("auth_token")?.value;

    if (!token) {
      return unauthenticated("Authorization token is missing or invalid");
    }

    if (!JWT_SECRET) {
      console.error("Token verification error: JWT_SECRET is not configured");
      return verificationUnavailable();
    }

    // Verify the token
    let decoded: { userId: string };
    try {
      decoded = jwt.verify(token, JWT_SECRET) as { userId: string };
    } catch {
      return unauthenticated("Invalid or expired token");
    }

    if (!decoded || typeof decoded.userId !== "string" || !decoded.userId) {
      return unauthenticated("Invalid or expired token");
    }

    // Get user details
    const { data: user, error: userError } = await supabaseAdmin
      .from("users")
      .select("subscription_status, is_trialing, role, email, first_name, last_name")
      .eq("id", decoded.userId)
      .maybeSingle();

    if (userError) {
      console.error("Token verification error: user lookup failed:", userError.message);
      return verificationUnavailable();
    }

    // Only a successful lookup that returns no row establishes the account is gone.
    if (!user) {
      return unauthenticated("User not found");
    }

    // The admin area only accepts a live, code-verified staff session. Applying the same
    // check here stops sign-in sending a pre-staff or ended admin token to a dashboard that
    // will redirect it straight back, which looped indefinitely.
    if (user.role === "admin") {
      const staff = await resolveStaffToken(token, liveGuardDeps);
      if (!staff.ok) {
        if (staff.status === 503) return verificationUnavailable();
        return unauthenticated("Please sign in again");
      }
    }

    // Return decoded token data along with subscription status
    return NextResponse.json({
      success: true,
      message: "Token is valid",
      user: {
        ...decoded,
        subscriptionStatus: user.subscription_status,
        isTrialing: user.is_trialing || false,
        firstName: user.first_name,
        lastName: user.last_name,
        email: user.email,
        role: user.role
      }
    });

  } catch (error) {
    console.error("Token verification error:", error);
    return verificationUnavailable();
  }
}
