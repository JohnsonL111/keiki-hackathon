import { randomInt } from "node:crypto";
import { all, get, id, now, run } from "./db.ts";
import { sendSystemSms } from "./delivery.ts";

export type TrustedContact = { id: string; name: string; phone: string; verified: boolean };

const toContact = (r: Record<string, unknown>): TrustedContact => ({
  id: r.id as string,
  name: r.name as string,
  phone: r.phone as string,
  verified: Boolean(r.verified),
});

export function listContacts(userId: string) {
  return all("SELECT * FROM trusted_contacts WHERE user_id = ? ORDER BY created_at", userId).map(toContact);
}

export function getContact(userId: string, contactId: string) {
  const r = get("SELECT * FROM trusted_contacts WHERE id = ? AND user_id = ?", contactId, userId);
  return r ? toContact(r) : undefined;
}

/**
 * Adding a contact texts them a code. Only after the user enters the code the
 * contact received (proving the contact agreed) can the contact receive alerts.
 */
export async function addContact(userId: string, userName: string, name: string, phone: string) {
  const code = String(randomInt(100000, 999999));
  const cid = id();
  run(
    "INSERT INTO trusted_contacts (id, user_id, name, phone, verified, verify_code, created_at) VALUES (?,?,?,?,0,?,?)",
    cid, userId, name, phone, code, now(),
  );
  await sendSystemSms(
    phone,
    `${userName || "Someone"} wants to add you as a trusted contact for safety check-ins. ` +
      `If you agree, give them this code: ${code}. You'd only be texted if they miss a check-in they set up. Reply STOP to opt out.`,
  );
  return getContact(userId, cid)!;
}

export function verifyContact(userId: string, contactId: string, code: string) {
  const r = get<{ verify_code: string | null }>(
    "SELECT verify_code FROM trusted_contacts WHERE id = ? AND user_id = ?", contactId, userId,
  );
  if (!r || !r.verify_code || r.verify_code !== code.trim()) return false;
  run("UPDATE trusted_contacts SET verified = 1, verify_code = NULL WHERE id = ?", contactId);
  return true;
}

export function deleteContact(userId: string, contactId: string) {
  run("DELETE FROM trusted_contacts WHERE id = ? AND user_id = ?", contactId, userId);
}

export function escalationText(userName: string, sessionDescription: string, expectedBy: string) {
  return (
    `Automated check-in alert: ${userName || "Your contact"} set up a safety check-in ` +
    `("${sessionDescription}") and hasn't confirmed they're OK since ${expectedBy}. ` +
    `A missed check-in often just means a dead phone. Please try reaching them directly. ` +
    `This service is not an emergency service; if you believe they are in danger, call 911.`
  );
}
