import { NextRequest, NextResponse } from "next/server";
import sendEmail from "@/lib/sendEmail";
import { SUPPORT_INBOX_ADDRESS } from "@/lib/mail/transport";
import { getContactEmailHTML } from "@/utils/email-templates/contactEmail";
import {
  buildContactEnquirySubject,
  CONTACT_HONEYPOT_FIELD,
  contactEnquirySchema,
  ENQUIRY_TYPE_LABELS,
} from "@/lib/contact/contact-enquiry";
import { createFixedWindowRateLimiter } from "@/lib/contact/rate-limit";
import jwt from "jsonwebtoken";
import { getJwtSecret } from "@/lib/admin/session";
import { getSupportConfig } from "@/lib/support/config";
import { recordContactEnquiry, type ContactCustomer } from "@/lib/support/contact-intake";
import { SupportNotReadyError } from "@/lib/support/errors";
import { getSupportStore, type SupportStore } from "@/lib/support/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 20_000;
const TEN_MINUTES_MS = 10 * 60 * 1000;

const ipRateLimiter = createFixedWindowRateLimiter({ limit: 5, windowMs: TEN_MINUTES_MS });
const emailRateLimiter = createFixedWindowRateLimiter({ limit: 3, windowMs: TEN_MINUTES_MS });

const SEND_FAILED_MESSAGE = "We couldn't send your message right now. Please try again later.";
const UNAVAILABLE_MESSAGE =
  "Our contact form is temporarily unavailable. Please email info@eatinout.com and we'll get back to you.";
const RATE_LIMITED_MESSAGE = "Too many messages sent. Please wait a few minutes and try again.";

function failure(status: number, message: string) {
  return NextResponse.json({ success: false, error: message, message }, { status });
}

function getClientIp(req: NextRequest) {
  const forwardedFor = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwardedFor || req.headers.get("x-real-ip")?.trim() || "unknown";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(req: NextRequest) {
  const declaredLength = Number(req.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_BODY_BYTES) return failure(413, "Message is too large.");

  let body: unknown;
  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return failure(413, "Message is too large.");
    body = JSON.parse(raw);
  } catch {
    return failure(400, "Invalid request.");
  }
  if (!isRecord(body)) return failure(400, "Invalid request.");

  const honeypot = body[CONTACT_HONEYPOT_FIELD];
  if (typeof honeypot === "string" && honeypot.trim() !== "") {
    console.warn("[contact] Honeypot field filled; enquiry discarded");
    return NextResponse.json({ success: true, message: "Thanks, your message has been sent." });
  }

  if (!ipRateLimiter(getClientIp(req))) return failure(429, RATE_LIMITED_MESSAGE);

  const parsed = contactEnquirySchema.safeParse(body);
  if (!parsed.success) {
    return failure(400, parsed.error.issues[0]?.message ?? "Please check the form and try again.");
  }
  const enquiry = parsed.data;

  if (!emailRateLimiter(enquiry.email.toLowerCase())) return failure(429, RATE_LIMITED_MESSAGE);

  const html = getContactEmailHTML(
    enquiry.type === "user"
      ? {
          type: "user",
          name: enquiry.name,
          email: enquiry.email,
          enquiryType: ENQUIRY_TYPE_LABELS[enquiry.enquiryType],
          message: enquiry.message,
        }
      : {
          type: "restaurant",
          name: enquiry.name,
          email: enquiry.email,
          phone: enquiry.phone,
          restaurantName: enquiry.restaurantName,
          location: enquiry.location,
          message: enquiry.message,
        },
  );

  const config = getSupportConfig();
  if (!config.enabled) {
    console.error(`[contact] Support inbox not configured; missing: ${config.missing.join(", ")}`);
    return failure(503, UNAVAILABLE_MESSAGE);
  }

  const store = getSupportStore();
  let referenceCode: string;
  try {
    const customer = await getSignedInCustomer(req, store);
    const result = await recordContactEnquiry(enquiry, customer, store);
    referenceCode = result.referenceCode;
  } catch (error) {
    if (error instanceof SupportNotReadyError) {
      console.error("[contact] Support inbox tables are missing");
      return failure(503, UNAVAILABLE_MESSAGE);
    }
    console.error("[contact] Failed to store enquiry:", error instanceof Error ? error.name : "unknown");
    return failure(500, SEND_FAILED_MESSAGE);
  }

  // Staff notification only. The conversation is already stored, so a failed notification must
  // not turn a saved message into an error the customer would retry (creating a duplicate).
  try {
    await sendEmail(SUPPORT_INBOX_ADDRESS, `${buildContactEnquirySubject(enquiry)} [Ref: ${referenceCode}]`, html, {
      replyTo: { name: enquiry.name, address: enquiry.email },
      headers: {
        "X-EatinOut-Source": "contact-form",
        "X-EatinOut-Enquiry-Type": enquiry.type,
        "X-EatinOut-Support": "contact-notification",
      },
    });
  } catch {
    console.warn("[contact] Staff notification email failed; enquiry is stored in the support inbox");
  }

  return NextResponse.json({
    success: true,
    reference: referenceCode,
    message: "Thanks, your message has been sent. We'll reply to you by email.",
  });
}

async function getSignedInCustomer(req: NextRequest, store: SupportStore): Promise<ContactCustomer | null> {
  const token = req.cookies.get("auth_token")?.value;
  const secret = getJwtSecret();
  if (!token || !secret) return null;

  let userId: unknown;
  try {
    userId = (jwt.verify(token, secret) as { userId?: unknown }).userId;
  } catch {
    return null;
  }
  if (typeof userId !== "string" || userId === "") return null;

  const user = await store.getUser(userId);
  if (!user || user.is_deleted || user.role !== "user" || !user.email) return null;
  return { userId: user.id, email: user.email };
}
