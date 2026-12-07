import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import sendEmail from "../lib/sendEmail.ts";

const API_KEY = "re_test_key_do_not_log";
const OTP_SUBJECT = "482913 is your EatinOut verification code";
const OTP_HTML = "<p>Your code is <strong>482913</strong></p>";
const RECIPIENT = "customer@example.com";

const KEY_NAME = "RESEND_TRANSACTIONAL_API_KEY";
const OTHER_RESEND_KEYS = ["RESEND_API_KEY", "RESEND_INBOUND_API_KEY"];

let originalFetch;
let originalEnv;
let logs;
let originalLog;
let originalError;

function mockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return calls;
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function allLogs() {
  return logs.join("\n");
}

function assertNoSecretsLogged() {
  const output = allLogs();
  assert.ok(!output.includes(API_KEY), "API key must never be logged");
  assert.ok(!output.includes("482913"), "OTP code must never be logged");
  assert.ok(!output.includes(RECIPIENT), "recipient address must not be logged");
}

beforeEach(() => {
  originalFetch = globalThis.fetch;
  originalEnv = Object.fromEntries([KEY_NAME, ...OTHER_RESEND_KEYS].map((name) => [name, process.env[name]]));
  for (const name of OTHER_RESEND_KEYS) delete process.env[name];
  process.env[KEY_NAME] = API_KEY;
  logs = [];
  originalLog = console.log;
  originalError = console.error;
  console.log = (...args) => logs.push(args.map(String).join(" "));
  console.error = (...args) => logs.push(args.map(String).join(" "));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const [name, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  console.log = originalLog;
  console.error = originalError;
});

test("sends through the Resend HTTPS API with the existing sender, recipient, subject and HTML", async () => {
  const calls = mockFetch(() => jsonResponse(200, { id: "email_123" }));

  const result = await sendEmail(RECIPIENT, OTP_SUBJECT, OTP_HTML);

  assert.equal(result, undefined);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${API_KEY}`);
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.ok(calls[0].init.signal, "request must have a timeout signal");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    from: '"Eatinout" <Info@eatinout.com>',
    to: [RECIPIENT],
    subject: OTP_SUBJECT,
    html: OTP_HTML,
  });
  assert.match(allLogs(), /Email sent \(id email_123\)/);
  assertNoSecretsLogged();
});

test("succeeds when Resend returns a 2xx response without a JSON body", async () => {
  mockFetch(() => new Response("", { status: 200 }));
  await sendEmail(RECIPIENT, OTP_SUBJECT, OTP_HTML);
  assert.match(allLogs(), /Email sent/);
  assertNoSecretsLogged();
});

for (const [status, name, message] of [
  [403, "validation_error", "The eatinout.com domain is not verified. Please, add and verify your domain."],
  [422, "validation_error", "Invalid `to` field. customer@example.com is not a valid address."],
  [401, "restricted_api_key", "This API key is restricted to only send emails"],
  [429, "rate_limit_exceeded", "Too many requests."],
  [500, "application_error", "Something went wrong."],
]) {
  test(`throws "Failed to send email" and logs a safe diagnostic when Resend returns ${status} ${name}`, async () => {
    mockFetch(() => jsonResponse(status, { statusCode: status, name, message }));

    await assert.rejects(() => sendEmail(RECIPIENT, OTP_SUBJECT, OTP_HTML), {
      message: "Failed to send email",
    });

    const output = allLogs();
    assert.match(output, new RegExp(`Resend returned ${status} name=${name}`));
    assert.doesNotMatch(output, /Email sent/);
    assertNoSecretsLogged();
  });
}

test("throws when Resend returns an error with a non-JSON body", async () => {
  mockFetch(() => new Response("<html>Bad gateway</html>", { status: 502 }));
  await assert.rejects(() => sendEmail(RECIPIENT, OTP_SUBJECT, OTP_HTML), { message: "Failed to send email" });
  assert.match(allLogs(), /Resend returned 502 name=unknown/);
  assertNoSecretsLogged();
});

test("throws when the network request fails or times out", async () => {
  mockFetch(() => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  });
  await assert.rejects(() => sendEmail(RECIPIENT, OTP_SUBJECT, OTP_HTML), { message: "Failed to send email" });
  assert.match(allLogs(), /Resend request failed \(TimeoutError\)/);
  assertNoSecretsLogged();
});

test("refuses to send and does not call the API when RESEND_TRANSACTIONAL_API_KEY is missing", async () => {
  delete process.env[KEY_NAME];
  const calls = mockFetch(() => jsonResponse(200, { id: "should_not_happen" }));

  await assert.rejects(() => sendEmail(RECIPIENT, OTP_SUBJECT, OTP_HTML), { message: "Failed to send email" });

  assert.equal(calls.length, 0);
  assert.match(allLogs(), /RESEND_TRANSACTIONAL_API_KEY is not configured/);
  assertNoSecretsLogged();
});

test("does not fall back to the CRM or legacy Resend keys when the transactional key is missing", async () => {
  delete process.env[KEY_NAME];
  process.env.RESEND_API_KEY = "re_crm_key_must_not_be_used";
  process.env.RESEND_INBOUND_API_KEY = "re_inbound_key_must_not_be_used";
  const calls = mockFetch(() => jsonResponse(200, { id: "should_not_happen" }));

  await assert.rejects(() => sendEmail(RECIPIENT, OTP_SUBJECT, OTP_HTML), { message: "Failed to send email" });

  assert.equal(calls.length, 0);
  const output = allLogs();
  assert.ok(!output.includes("re_crm_key_must_not_be_used"));
  assert.ok(!output.includes("re_inbound_key_must_not_be_used"));
});

test("uses only the transactional key when the CRM keys are also set", async () => {
  process.env.RESEND_API_KEY = "re_crm_key_must_not_be_used";
  process.env.RESEND_INBOUND_API_KEY = "re_inbound_key_must_not_be_used";
  const calls = mockFetch(() => jsonResponse(200, { id: "email_456" }));

  await sendEmail(RECIPIENT, OTP_SUBJECT, OTP_HTML);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${API_KEY}`);
});

test("the email utility reads no Resend key other than RESEND_TRANSACTIONAL_API_KEY", () => {
  const source = readFileSync(new URL("../lib/sendEmail.ts", import.meta.url), "utf8");
  const keysRead = [...source.matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((match) => match[1]);
  assert.deepEqual(keysRead, [KEY_NAME]);
});

test("no source file still contains Microsoft SMTP settings or credentials", () => {
  const files = ["lib/sendEmail.ts", "app/api/send-contact-email/route.ts", "app/api/restaurant/request-email-change/route.ts"];
  for (const file of files) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /smtp\.office365\.com/, `${file} still references Microsoft SMTP`);
    assert.doesNotMatch(source, /nodemailer/, `${file} still uses nodemailer`);
    assert.doesNotMatch(source, /pass\s*:/, `${file} still contains an SMTP password`);
    if (file !== "lib/sendEmail.ts") assert.match(source, /from "@\/lib\/sendEmail"/, `${file} must use sendEmail`);
  }
});
