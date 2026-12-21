const RESEND_API_URL = "https://api.resend.com/emails";
const FROM_EMAIL = "Info@eatinout.com";
const DEFAULT_FROM_NAME = "Eatinout";
const REQUEST_TIMEOUT_MS = 10_000;
const EMAIL_ADDRESS_PATTERN = /[^\s@<>"']+@[^\s@<>"']+/g;

export interface SendEmailOptions {
  fromName?: string;
  replyTo?: { name: string; address: string };
  headers?: Record<string, string>;
  /**
   * Accepted for compatibility with callers written for the retired Microsoft Graph provider.
   * Resend does not store a Sent Items copy, so this option has no effect.
   */
  saveToSentItems?: boolean;
  /**
   * Stable identifier for the event this email represents, e.g. `welcome/<subscriptionId>`.
   * Resend sends each key at most once per 24 hours. Use IDs only: never email addresses, tokens or codes.
   */
  idempotencyKey?: string;
}

// Display names can come from user input (e.g. the contact form), so characters that could break out of
// the quoted mailbox or inject header lines are removed.
function safeDisplayName(name: string): string {
  return name.replace(/["<>\\\r\n]/g, "").trim().slice(0, 100);
}

function formatMailbox(name: string, address: string): string {
  const displayName = safeDisplayName(name);
  return displayName ? `"${displayName}" <${address}>` : address;
}

async function describeResendError(response: Response): Promise<string> {
  try {
    const body = await response.json();
    const name = typeof body?.name === "string" ? body.name : "unknown";
    // Resend can echo the recipient address in validation messages, so addresses are redacted before logging.
    const message =
      typeof body?.message === "string" ? body.message.replace(EMAIL_ADDRESS_PATTERN, "[redacted]").slice(0, 200) : "";
    return `name=${name}${message ? ` message="${message}"` : ""}`;
  } catch {
    return "name=unknown";
  }
}

async function readEmailId(response: Response): Promise<string | null> {
  try {
    const body = await response.json();
    return typeof body?.id === "string" ? body.id : null;
  } catch {
    return null;
  }
}

const sendEmail = async (to: string, subject: string, html: string, options: SendEmailOptions = {}) => {
  const apiKey = process.env.RESEND_TRANSACTIONAL_API_KEY?.trim();
  if (!apiKey) {
    console.error("[mail] Error sending email: RESEND_TRANSACTIONAL_API_KEY is not configured");
    throw new Error("Failed to send email");
  }

  const payload: Record<string, unknown> = {
    from: formatMailbox(options.fromName ?? DEFAULT_FROM_NAME, FROM_EMAIL),
    to: [to],
    subject,
    html,
  };
  if (options.replyTo) payload.reply_to = formatMailbox(options.replyTo.name, options.replyTo.address);
  if (options.headers && Object.keys(options.headers).length > 0) payload.headers = options.headers;

  const requestHeaders: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (options.idempotencyKey) requestHeaders["Idempotency-Key"] = options.idempotencyKey;

  let response: Response;
  try {
    response = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.name : "UnknownError";
    console.error(`[mail] Error sending email: Resend request failed (${reason})`);
    throw new Error("Failed to send email");
  }

  if (!response.ok) {
    console.error(`[mail] Error sending email: Resend returned ${response.status} ${await describeResendError(response)}`);
    throw new Error("Failed to send email");
  }

  const id = await readEmailId(response);
  console.log(`[mail] Email sent${id ? ` (id ${id})` : ""}`);
};

export default sendEmail;
