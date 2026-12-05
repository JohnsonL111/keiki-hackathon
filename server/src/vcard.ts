import type { Persona } from "./personas.ts";

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

/** Fold lines to 75 octets as vCard requires (approximation by characters). */
const fold = (line: string) => line.match(/.{1,74}/gu)?.join("\r\n ") ?? line;

/**
 * vCard 3.0 for a persona. Includes the texting line and the calling line so
 * both texts and calls show the persona's name. Notes the contact is AI.
 */
export function personaVCard(p: Persona): string {
  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `FN:${esc(p.name)}`,
    `N:;${esc(p.name)};;;`,
    `NOTE:${esc(`AI contact (${p.relationship}) from your Backup Network. ${p.purpose}`.trim())}`,
  ];
  if (p.smsNumber) lines.push(`TEL;TYPE=CELL,pref:${p.smsNumber}`);
  if (p.callNumber && p.callNumber !== p.smsNumber) lines.push(`TEL;TYPE=VOICE:${p.callNumber}`);
  const m = p.avatar.match(/^data:image\/(png|jpe?g);base64,(.+)$/);
  if (m) lines.push(`PHOTO;ENCODING=b;TYPE=${m[1].startsWith("jp") ? "JPEG" : "PNG"}:${m[2]}`);
  lines.push("END:VCARD");
  return lines.map(fold).join("\r\n") + "\r\n";
}
