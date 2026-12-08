import { z } from "zod"

export const CONTACT_HONEYPOT_FIELD = "website"

export const ENQUIRY_TYPE_LABELS = {
  account: "Account Issues",
  billing: "Billing Questions",
  technical: "Technical Support",
  feedback: "Feedback",
} as const

type EnquiryType = keyof typeof ENQUIRY_TYPE_LABELS
const ENQUIRY_TYPES = Object.keys(ENQUIRY_TYPE_LABELS) as [EnquiryType, ...EnquiryType[]]

// Values that can reach an email header (name, email, subject parts) must be
// single-line: CR/LF here is what enables header injection.
const SINGLE_LINE_FORBIDDEN = /[\u0000-\u001f\u007f\u2028\u2029]/
// The message body may contain newlines and tabs, but no other control characters.
const MESSAGE_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

const singleLine = (label: string, max: number) =>
  z
    .string({ required_error: `${label} is required`, invalid_type_error: `${label} is invalid` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be ${max} characters or fewer`)
    .refine((value) => !SINGLE_LINE_FORBIDDEN.test(value), `${label} contains invalid characters`)

const emailField = z
  .string({ required_error: "Email is required", invalid_type_error: "Email is invalid" })
  .trim()
  .min(1, "Email is required")
  .max(254, "Email is too long")
  .refine((value) => !SINGLE_LINE_FORBIDDEN.test(value), "Email contains invalid characters")
  .pipe(z.string().email("Enter a valid email address"))

const messageField = z
  .string({ required_error: "Message is required", invalid_type_error: "Message is invalid" })
  .trim()
  .min(1, "Message is required")
  .max(5000, "Message must be 5000 characters or fewer")
  .refine((value) => !MESSAGE_FORBIDDEN.test(value), "Message contains invalid characters")

const phoneField = z
  .string({ required_error: "Phone number is required", invalid_type_error: "Phone number is invalid" })
  .trim()
  .regex(/^[0-9+()\s-]{7,20}$/, "Enter a valid phone number")

export const contactEnquirySchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("user"),
    name: singleLine("Name", 100),
    email: emailField,
    enquiryType: z.enum(ENQUIRY_TYPES, { errorMap: () => ({ message: "Choose an enquiry type" }) }),
    message: messageField,
  }),
  z.object({
    type: z.literal("restaurant"),
    name: singleLine("Contact name", 100),
    email: emailField,
    phone: phoneField,
    restaurantName: singleLine("Restaurant/venue name", 150),
    location: singleLine("Location", 150),
    message: messageField,
  }),
])

export type ContactEnquiry = z.infer<typeof contactEnquirySchema>

const MAX_SUBJECT_LENGTH = 200

export function buildContactEnquirySubject(enquiry: ContactEnquiry): string {
  const subject =
    enquiry.type === "user"
      ? `Website enquiry: ${ENQUIRY_TYPE_LABELS[enquiry.enquiryType]} from ${enquiry.name}`
      : `Website enquiry: Restaurant/Venue partnership - ${enquiry.restaurantName} (${enquiry.name})`
  return subject.slice(0, MAX_SUBJECT_LENGTH)
}
