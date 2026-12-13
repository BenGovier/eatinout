import { NextRequest, NextResponse } from "next/server";
import sendEmail from "@/lib/sendEmail";
import { getContactEmailHTML } from "@/utils/email-templates/contactEmail";

export async function POST(req: NextRequest) {
  try {
    const data = await req.json();
    const { type, name, email, phone, restaurantName, location, enquiryType, message } = data;

    if (type !== "restaurant" && type !== "user") {
      return NextResponse.json({ error: "Invalid type" }, { status: 400 });
    }

    const html = getContactEmailHTML({
      type,
      name,
      email,
      phone,
      restaurantName,
      location,
      enquiryType,
      message,
    });

    await sendEmail(
      "info@eatinout.com",
      `New ${type === "restaurant" ? "Restaurant/Venue" : "User"} Enquiry`,
      html
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error sending email:", error);
    return NextResponse.json({ success: false, error: "Failed to send email" }, { status: 500 });
  }
}
