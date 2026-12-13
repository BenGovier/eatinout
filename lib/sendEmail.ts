const RESEND_API_URL = "https://api.resend.com/emails";
const FROM_ADDRESS = '"Eatinout" <Info@eatinout.com>';
const REQUEST_TIMEOUT_MS = 10_000;
const EMAIL_ADDRESS_PATTERN = /[^\s@<>"']+@[^\s@<>"']+/g;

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

const sendEmail = async (to: string, subject: string, html: string) => {
  const apiKey = process.env.RESEND_TRANSACTIONAL_API_KEY?.trim();
  if (!apiKey) {
    console.error("[mail] Error sending email: RESEND_TRANSACTIONAL_API_KEY is not configured");
    throw new Error("Failed to send email");
  }

  let response: Response;
  try {
    response = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: FROM_ADDRESS, to: [to], subject, html }),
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
