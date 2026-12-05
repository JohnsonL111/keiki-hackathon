import { createHmac, timingSafeEqual } from "node:crypto";
import { config, keikiEnabled, twilioEnabled } from "./config.ts";
import { id, now, run } from "./db.ts";

export class DeliveryError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.retryable = retryable;
  }
}

export function logDelivery(
  interventionId: string | null,
  personaId: string | null,
  channel: string,
  status: "sent" | "failed" | "mock",
  detail: string,
) {
  run(
    "INSERT INTO delivery_logs (id, intervention_id, persona_id, channel, status, detail, created_at) VALUES (?,?,?,?,?,?,?)",
    id(), interventionId, personaId, channel, status, detail.slice(0, 1000), now(),
  );
}

// ---------------- Keiki: proactive texts ----------------

/**
 * Send a proactive text through Keiki's developer "notice" endpoint. Keiki only
 * Uses the developer messaging API, which sends the text exactly as written
 * into an existing Keiki conversation. (The agent "notice" endpoint is not
 * used: Keiki hands a notice to the agent to reword, never verbatim.)
 * The user must text each persona once first so a conversation exists.
 * iMessage sends follow the line's recipient-reply and volume rules.
 */
export async function sendKeikiText(opts: {
  keikiAgentId: string | null;
  /** Keiki conversation id, recorded when the user last texted this persona. */
  conversationId: string | null;
  text: string;
  /** Stable per scheduled message, so a retry never sends twice. */
  idempotencyKey: string;
  interventionId?: string;
  personaId: string;
}): Promise<{ mock: boolean }> {
  if (!keikiEnabled() || !opts.keikiAgentId) {
    console.log(`[mock text] persona=${opts.personaId} conversation=${opts.conversationId ?? "(none)"}: ${opts.text}`);
    logDelivery(opts.interventionId ?? null, opts.personaId, "mock", "mock", opts.text);
    return { mock: true };
  }
  if (!opts.conversationId) {
    throw new DeliveryError("Text this contact once from your phone first, so they have a conversation to reply in.", false);
  }

  const res = await fetch(`${config.keiki.url}/api/v1/developer/messaging/messages`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.keiki.apiKey}`,
      "content-type": "application/json",
      "idempotency-key": opts.idempotencyKey,
    },
    body: JSON.stringify({ target: { conversationId: opts.conversationId }, text: opts.text, format: "plain" }),
    signal: AbortSignal.timeout(15_000),
  }).catch((err: Error) => {
    throw new DeliveryError(`Keiki unreachable: ${err.message}`, true);
  });

  const body = await res.text();
  if (!res.ok) {
    let parsed: { error?: string; retryable?: boolean } = {};
    try { parsed = JSON.parse(body); } catch { /* not JSON */ }
    const retryable = parsed.retryable ?? (res.status === 408 || res.status === 429 || res.status >= 500);
    const hint = parsed.error === "recipient_reply_required" ? " (Keiki needs you to reply before more texts can be sent)" : "";
    logDelivery(opts.interventionId ?? null, opts.personaId, "keiki", "failed", `${res.status} ${body}`);
    throw new DeliveryError(`Keiki ${res.status} ${parsed.error ?? ""}${hint}`.trim(), Boolean(retryable) && parsed.error !== "recipient_reply_required");
  }
  logDelivery(opts.interventionId ?? null, opts.personaId, "keiki", "sent", opts.text);
  return { mock: false };
}

// ---------------- Twilio: calls and system SMS ----------------

const twilioAuth = () =>
  "Basic " + Buffer.from(`${config.twilio.accountSid}:${config.twilio.authToken}`).toString("base64");

async function twilioPost(path: string, form: Record<string, string>) {
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.twilio.accountSid}/${path}`, {
    method: "POST",
    headers: { authorization: twilioAuth(), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
    signal: AbortSignal.timeout(15_000),
  }).catch((err: Error) => {
    throw new DeliveryError(`Twilio unreachable: ${err.message}`, true);
  });
  const json = (await res.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
  if (!res.ok) throw new DeliveryError(`Twilio ${res.status}: ${json.message ?? "error"}`, res.status >= 500 || res.status === 429);
  return json;
}

const escapeXml = (s: string) =>
  s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

/** Sign a call id so only Twilio, holding the link we built, can open its voice socket. */
export const signCallId = (callId: string) =>
  createHmac("sha256", config.internalToken).update(`call:${callId}`).digest("base64url");

export function verifyCallSig(callId: string, sig: string) {
  const want = Buffer.from(signCallId(callId));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Where Twilio fetches a call's TwiML. Signed so nobody else can open a call's voice socket. */
export const callTwimlUrl = (callId: string) =>
  `${config.publicUrl}/twilio/voice?callId=${callId}&sig=${signCallId(callId)}`;

export function relayTwiml(callId: string, greeting: string, voice: string) {
  const wsUrl = `${config.publicUrl.replace(/^http/, "ws")}/voice/relay?callId=${callId}&sig=${signCallId(callId)}`;
  return (
    `<?xml version="1.0" encoding="UTF-8"?><Response><Connect>` +
    `<ConversationRelay url="${escapeXml(wsUrl)}" welcomeGreeting="${escapeXml(greeting)}" ` +
    // The persona voices are Google voices (en-US-Journey-*), so name the provider explicitly.
    `welcomeGreetingInterruptible="any" ttsProvider="Google" voice="${escapeXml(voice)}" interruptible="any" />` +
    `</Connect></Response>`
  );
}

export async function placeCall(opts: {
  to: string;
  from: string;
  callId: string;
  greeting: string;
  voice: string;
  interventionId?: string;
  personaId: string;
}): Promise<{ sid: string | null; mock: boolean }> {
  if (!twilioEnabled()) {
    console.log(`[mock call] persona=${opts.personaId} -> ${opts.to || "(no phone)"} greeting="${opts.greeting}"`);
    logDelivery(opts.interventionId ?? null, opts.personaId, "mock", "mock", `call: ${opts.greeting}`);
    return { sid: null, mock: true };
  }
  if (!opts.to) throw new DeliveryError("Add your phone number in Settings so personas can call you.", false);
  // Twilio fetches the call's TwiML from us (Url) instead of receiving it inline:
  // trial accounts reject inline Twiml and a custom Timeout.
  const json = await twilioPost("Calls.json", {
    To: opts.to,
    From: opts.from || config.twilio.fromNumber,
    Url: callTwimlUrl(opts.callId),
    StatusCallback: `${config.publicUrl}/twilio/status?callId=${opts.callId}`,
    StatusCallbackEvent: "completed",
  });
  logDelivery(opts.interventionId ?? null, opts.personaId, "twilio-call", "sent", `sid=${json.sid}`);
  return { sid: json.sid ?? null, mock: false };
}

/** Plain SMS from the service's own number. Used only for trusted-contact verification and alerts. */
export async function sendSystemSms(to: string, body: string, interventionId?: string) {
  if (!twilioEnabled()) {
    console.log(`[mock sms] -> ${to}: ${body}`);
    logDelivery(interventionId ?? null, null, "mock", "mock", `sms to ${to}: ${body}`);
    return { mock: true };
  }
  await twilioPost("Messages.json", { To: to, From: config.twilio.fromNumber, Body: body });
  logDelivery(interventionId ?? null, null, "twilio-sms", "sent", `to ${to}`);
  return { mock: false };
}

/** Validate X-Twilio-Signature (HMAC-SHA1 over URL + sorted POST params). */
export function verifyTwilioSignature(url: string, params: Record<string, string>, signature: string): boolean {
  if (!config.twilio.authToken) return true; // mock mode
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const expected = createHmac("sha1", config.twilio.authToken).update(data).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature ?? "");
  return a.length === b.length && timingSafeEqual(a, b);
}
