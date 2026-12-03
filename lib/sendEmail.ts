import { createMailTransport, describeMailError, MAIL_FROM_ADDRESS } from "@/lib/mail/transport";

const DEFAULT_FROM_NAME = "Eatinout";

export interface SendEmailOptions {
  fromName?: string;
  replyTo?: { name: string; address: string };
  headers?: Record<string, string>;
}

const sendEmail = async (to: string, subject: string, html: string, options: SendEmailOptions = {}) => {
  try {
    const transporter = createMailTransport();

    await transporter.sendMail({
      from: { name: options.fromName ?? DEFAULT_FROM_NAME, address: MAIL_FROM_ADDRESS },
      to,
      subject,
      html,
      replyTo: options.replyTo,
      headers: options.headers,
    });
    console.log(`✅ Email sent to ${to}`);
  } catch (error) {
    console.error("❌ Error sending email:", describeMailError(error));
    throw new Error("Failed to send email");
  }
};

export default sendEmail;
