// api/auth/check-session/route.ts
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import supabaseAdmin from "@/lib/supabase/admin";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import { isStaffSchemaReady } from "@/lib/admin/db";

dotenv.config();

const JWT_SECRET = process.env.JWT_SECRET as string;

export async function GET(req: Request) {
  // Try NextAuth session (SSO)
  const session = await getServerSession(authOptions);

  if (session?.user?.email) {
    const { data: user, error: userError } = await supabaseAdmin
      .from("users")
      .select("id, email, role, first_name, last_name, subscription_status, is_trialing")
      .eq("email", session.user.email)
      .limit(1)
      .maybeSingle();
    if (userError) throw new Error(userError.message);

    if (!user) {
      return NextResponse.json({ message: "User not found" }, { status: 404 });
    }

    // if (user.role === "user" && user.subscriptionStatus === "cancelled") {
    //   const res = await axios.post(
    //     `${process.env.NEXTAUTH_URL}/api/payment/create-checkout-session`,
    //     {
    //       email: user.email,
    //     }
    //   );

    //   return NextResponse.json({
    //     message: "Subscription cancelled. Redirect to Stripe checkout.",
    //     redirectUrl: res.data.url, // send Stripe URL to client
    //   });
    // }
    // Staff must sign in with password and an email code; social sign-in never grants admin access.
    if (user.role === "admin" && (await isStaffSchemaReady().catch(() => true))) {
      return NextResponse.json(
        {
          message: "Staff accounts sign in with email, password and a sign-in code.",
          requiresStaffLogin: true,
        },
        { status: 403 }
      );
    }

    let restaurantId: string | undefined = undefined;

    if (user.role === "restaurant") {
      // If role is restaurant, fetch corresponding restaurant document
      const { data: restaurant, error: restaurantError } = await supabaseAdmin
        .from("restaurants")
        .select("id")
        .eq("user_id", user.id)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (restaurantError) throw new Error(restaurantError.message);
  
      if (restaurant) {
        restaurantId = restaurant.id;
      } else {
        return NextResponse.json(
          { message: "Associated restaurant not found" },
          { status: 404 }
        );
      }
    }
  

    const token = jwt.sign(
      {
        userId: user.id,
        email: user.email,
        role: user.role,
        firstName: user.first_name,
        lastName: user.last_name,
        restaurantId: restaurantId,
        subscriptionStatus: user.subscription_status || "inactive",
        isTrialing: user.is_trialing || false,
      },
      JWT_SECRET,
      { expiresIn: "365d" }
    );

    console.log(`Login successful for: ${user.email}, role: ${user.role}`);

    const response = NextResponse.json({
      message: "SSO user session active",
      email: user.email,
      role: user.role,
      subscriptionStatus: user.subscription_status,
      isTrialing: user.is_trialing || false,
    });

    response.cookies.set({
      name: "auth_token",
      value: token,
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });

    response.cookies.set({
      name: "user_role",
      value: user.role,
      path: "/",
      maxAge: 60 * 60 * 24 * 365, // 7 days
    });

    return response;
  }
  // Try JWT from cookie (manual login)
  const cookieHeader = req.headers.get("cookie");
  const cookies = Object.fromEntries(
    (cookieHeader || "").split(";").map((c) => c.trim().split("="))
  );

  const token = cookies["auth_token"];
  if (token) {
    try {
      const decoded : any = jwt.verify(token, JWT_SECRET);

      return NextResponse.json({
        message: "JWT session active",
        email: decoded.email,
        role: decoded.role,
        subscriptionStatus: decoded.subscriptionStatus,
        isTrialing: decoded.isTrialing || false,
      });
    } catch (err) {
      return NextResponse.json(
        { message: "Invalid or expired token" },
        { status: 401 }
      );
    }
  }

  return NextResponse.json(
    { message: "No active session found" },
    { status: 401 }
  );
}
