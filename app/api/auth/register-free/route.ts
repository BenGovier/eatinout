// api/auth/register-free/route.ts
// Free (no-subscription) registration for National Big Brand offers.
// Never creates Stripe subscriptions, payments, trials or checkout sessions.
import { type NextRequest, NextResponse } from "next/server";
import supabaseAdmin from "@/lib/supabase/admin";
import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import jwt from "jsonwebtoken";
import Stripe from "stripe";
import {
  VerificationUnavailableError,
  consumeRegistrationPass,
  normalizeEmail,
  releaseRegistrationPass,
  type ConsumedPass,
} from "@/lib/email-verification";
import { SOCIAL_SIGNUP_COOKIE } from "@/lib/social-signup";
import { buildMarketingConsentFields } from "@/lib/marketing-consent";
import { MOBILE_NUMBER_ERROR, normalizeOptionalMobile } from "@/lib/mobile-number";
import { validateSurname } from "@/lib/person-name";
import { CONSENT_COOKIE, hasAnalyticsConsent } from "@/lib/consent";
import { VISITOR_COOKIE, recordVerifiedRegistration } from "@/lib/national/merchant-events";

const MAX_FIELD_LENGTH = 255;
const MIN_PASSWORD_LENGTH = 8;
// bcrypt only uses the first 72 BYTES of a password (multi-byte characters count more than once)
const MAX_PASSWORD_BYTES = 72;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export async function POST(req: NextRequest) {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    console.error("JWT_SECRET is not configured; refusing free registration");
    return NextResponse.json(
      { success: false, message: "Registration is temporarily unavailable" },
      { status: 500 }
    );
  }

  try {
    let requestBody: Record<string, unknown>;
    try {
      requestBody = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, message: "Invalid request body" },
        { status: 400 }
      );
    }

    if (!requestBody || typeof requestBody !== "object") {
      return NextResponse.json(
        { success: false, message: "Invalid request body" },
        { status: 400 }
      );
    }

    const { firstName, lastName, email, password, confirmPassword, mobile, zipCode, verificationPass, acceptedTerms, marketingEmailConsent } = requestBody;

    if (
      !isNonEmptyString(firstName) ||
      !isNonEmptyString(lastName) ||
      !isNonEmptyString(email) ||
      typeof password !== "string" ||
      password.length === 0 ||
      !isNonEmptyString(zipCode)
    ) {
      return NextResponse.json(
        { success: false, message: "Missing required fields" },
        { status: 400 }
      );
    }

    if (acceptedTerms !== true) {
      return NextResponse.json(
        { success: false, message: "Please agree to the Terms and Privacy Policy." },
        { status: 400 }
      );
    }

    const normalizedMobile = normalizeOptionalMobile(mobile);
    if (normalizedMobile === "invalid") {
      return NextResponse.json(
        { success: false, message: MOBILE_NUMBER_ERROR },
        { status: 400 }
      );
    }

    if (marketingEmailConsent !== undefined && typeof marketingEmailConsent !== "boolean") {
      return NextResponse.json(
        { success: false, message: "Invalid registration details" },
        { status: 400 }
      );
    }

    const trimmedFirstName = firstName.trim();
    const surname = validateSurname(lastName);
    if (!surname.ok) {
      return NextResponse.json(
        { success: false, message: surname.message },
        { status: 400 }
      );
    }
    const trimmedLastName = surname.value;
    const trimmedZipCode = zipCode.trim();
    const trimmedMobile = normalizedMobile;
    // Same normalisation as the existing registration endpoint, plus trim
    const normalizedEmail = normalizeEmail(email);

    if (
      !normalizedEmail ||
      trimmedFirstName.length > MAX_FIELD_LENGTH ||
      trimmedLastName.length > MAX_FIELD_LENGTH ||
      trimmedZipCode.length > MAX_FIELD_LENGTH ||
      (trimmedMobile !== null && trimmedMobile.length > MAX_FIELD_LENGTH)
    ) {
      return NextResponse.json(
        { success: false, message: "Invalid registration details" },
        { status: 400 }
      );
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
      return NextResponse.json(
        { success: false, message: "Password must be at least 8 characters" },
        { status: 400 }
      );
    }

    if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
      return NextResponse.json(
        { success: false, message: "Password is too long" },
        { status: 400 }
      );
    }

    if (typeof confirmPassword !== "string" || confirmPassword !== password) {
      return NextResponse.json(
        { success: false, message: "Passwords don't match. Please re-enter your password." },
        { status: 400 }
      );
    }

    // Never create duplicate accounts and never touch an existing record
    const { data: existingUser, error: existingUserError } = await supabaseAdmin
      .from("users")
      .select("id")
      .eq("email", normalizedEmail)
      .limit(1)
      .maybeSingle();
    if (existingUserError) {
      console.error("Error checking for existing user:", existingUserError.message);
      return NextResponse.json(
        { success: false, message: "Error checking for existing user" },
        { status: 500 }
      );
    }
    if (existingUser) {
      return NextResponse.json(
        { success: false, message: "User already exists with this email" },
        { status: 400 }
      );
    }

    if (trimmedMobile) {
      const { data: existingMobile, error: existingMobileError } = await supabaseAdmin
        .from("users")
        .select("id")
        .eq("mobile", trimmedMobile)
        .limit(1)
        .maybeSingle();
      if (existingMobileError) {
        console.error("Error checking for existing mobile:", existingMobileError.message);
        return NextResponse.json(
          { success: false, message: "Error checking for existing user" },
          { status: 500 }
        );
      }
      if (existingMobile) {
        return NextResponse.json(
          { success: false, message: "Mobile number already in use" },
          { status: 400 }
        );
      }
    }

    // Email OTP verification is mandatory: consume the single-use pass before
    // creating anything so it cannot be replayed for a second account.
    let consumedPass: ConsumedPass | null;
    try {
      consumedPass = await consumeRegistrationPass(normalizedEmail, verificationPass);
    } catch (passError) {
      if (passError instanceof VerificationUnavailableError) {
        return NextResponse.json(
          { success: false, message: "Registration is temporarily unavailable" },
          { status: 503 }
        );
      }
      console.error("Error checking verification pass:", (passError as Error)?.message);
      return NextResponse.json(
        { success: false, message: "Registration failed" },
        { status: 500 }
      );
    }
    if (!consumedPass) {
      return NextResponse.json(
        {
          success: false,
          error: "email_not_verified",
          message: "Please verify your email address before creating your account",
        },
        { status: 403 }
      );
    }

    const { data: createdUser, error: createError } = await supabaseAdmin
      .from("users")
      .insert({
        // 24-char hex id, same format as the existing registration endpoint
        id: randomBytes(12).toString("hex"),
        first_name: trimmedFirstName,
        last_name: trimmedLastName,
        email: normalizedEmail,
        password_hash: await bcrypt.hash(password, 10),
        mobile: trimmedMobile,
        // Only sent when provided, so blank-mobile signups never depend on this column.
        ...(trimmedMobile ? { mobile_phone: trimmedMobile } : {}),
        zip_code: trimmedZipCode,
        role: "user",
        registration_type: "free",
        subscription_status: "inactive",
        is_trialing: false,
        has_subscribed_before: false,
        selected_price_id: null,
        email_verified_at: consumedPass.verifiedAt,
        ...buildMarketingConsentFields(marketingEmailConsent),
      })
      .select("id, first_name, last_name, email, zip_code, role, registration_type")
      .single();

    if (createError || !createdUser) {
      // 23505 = unique_violation (concurrent signup with the same email)
      if (createError?.code === "23505") {
        return NextResponse.json(
          { success: false, message: "User already exists with this email" },
          { status: 400 }
        );
      }
      console.error("Error saving free user:", createError?.message);
      await releaseRegistrationPass(consumedPass);
      return NextResponse.json(
        { success: false, message: "Error creating user" },
        { status: 500 }
      );
    }

    const user = {
      _id: createdUser.id as string,
      firstName: createdUser.first_name as string,
      lastName: createdUser.last_name as string,
      email: createdUser.email as string,
      zipCode: createdUser.zip_code as string,
      role: createdUser.role as string,
      registrationType: createdUser.registration_type as string,
    };

    await recordVerifiedRegistration({
      userId: user._id,
      visitorId: req.cookies.get(VISITOR_COOKIE)?.value,
      analyticsConsent: hasAnalyticsConsent(req.cookies.get(CONSENT_COOKIE)?.value),
    });

    // Stripe customer only — no subscription, payment, trial or checkout.
    // Matches the existing registration: a failure here does not fail signup.
    try {
      const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
      if (!stripeSecretKey) throw new Error("STRIPE_SECRET_KEY is not configured");
      const stripe = new Stripe(stripeSecretKey);
      const customer = await stripe.customers.create({
        email: user.email,
        name: [user.firstName, user.lastName].filter(Boolean).join(" "),
        metadata: { userId: user._id, registrationType: "free" },
      });
      const { error: stripeSaveError } = await supabaseAdmin
        .from("users")
        .update({ stripe_customer_id: customer.id })
        .eq("id", user._id);
      if (stripeSaveError) throw new Error(stripeSaveError.message);
    } catch (stripeError: any) {
      console.error("Error creating Stripe customer for free user:", stripeError?.message);
    }

    let token: string;
    try {
      token = jwt.sign(
        { userId: user._id, email: user.email, role: user.role },
        jwtSecret,
        { expiresIn: "365d" }
      );
    } catch (tokenError: any) {
      console.error("Error creating JWT token:", tokenError?.message);
      return NextResponse.json(
        { success: false, message: "Error creating authentication token" },
        { status: 500 }
      );
    }

    const response = NextResponse.json(
      {
        success: true,
        message: "User registered successfully",
        user: {
          _id: user._id,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          role: user.role,
          zipCode: user.zipCode,
          registrationType: user.registrationType,
        },
      },
      { status: 201 }
    );

    // Same cookie conventions as the existing registration endpoint
    response.cookies.set({
      name: "auth_token",
      value: token,
      httpOnly: true,
      path: "/",
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 365,
    });
    response.cookies.delete(SOCIAL_SIGNUP_COOKIE);

    return response;
  } catch (error: any) {
    console.error("Unhandled free registration error:", error?.message);
    return NextResponse.json(
      { success: false, message: "Registration failed" },
      { status: 500 }
    );
  }
}
