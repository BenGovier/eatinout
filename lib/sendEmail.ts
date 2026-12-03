import { createMailTransport, describeMailError, MAIL_FROM_ADDRESS } from "@/lib/mail/transport";
import { sendViaGraph } from "@/lib/mail/graph";
import { sendViaResend } from "@/lib/mail/resend";
import { getMailProvider } from "@/lib/mail/provider";

const DEFAULT_FROM_NAME = "Eatinout";

export interface SendEmailOptions {
  fromName?: string;
  replyTo?: { name: string; address: string };
  headers?: Record<string, string>;
  /**
   * Keep a copy in the Info@eatinout.com Sent Items folder (Microsoft Graph only; ignored by SMTP).
   * Defaults to false. Only enable it for support and business correspondence; never for messages
   * containing one-time codes, password-reset links or other credentials.
   */
  saveToSentItems?: boolean;
  /**
   * Stable identifier for the event this email represents, e.g. `welcome/<subscriptionId>`
   * (Resend only; ignored by SMTP and Graph). Resend sends each key at most once per 24 hours.
   * Use IDs only: never email addresses, tokens or codes.
   */
  idempotencyKey?: string;
}

const sendEmail = async (to: string, subject: string, html: string, options: SendEmailOptions = {}) => {
  try {
    const sender = { name: options.fromName ?? DEFAULT_FROM_NAME, address: MAIL_FROM_ADDRESS };
    const provider = getMailProvider();

    if (provider === "resend") {
      await sendViaResend({
        to,
        subject,
        html,
        replyTo: options.replyTo,
        headers: options.headers,
        idempotencyKey: options.idempotencyKey,
      });
    } else if (provider === "graph") {
      await sendViaGraph({
        sender,
        to,
        subject,
        html,
        replyTo: options.replyTo,
        headers: options.headers,
        saveToSentItems: options.saveToSentItems,
      });
    } else {
      const transporter = createMailTransport();

      await transporter.sendMail({
        from: sender,
        to,
        subject,
        html,
        replyTo: options.replyTo,
        headers: options.headers,
      });
    }
    console.log(`✅ Email sent to ${to}`);
  } catch (error) {
    console.error("❌ Error sending email:", describeMailError(error));
    throw new Error("Failed to send email");
  }
};

export default sendEmail;
