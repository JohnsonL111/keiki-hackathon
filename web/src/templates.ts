import type { PersonaInput, Trigger } from "./types";

const base: PersonaInput = {
  name: "",
  avatar: "🙂",
  relationship: "friend",
  description: "",
  purpose: "",
  personality: { traits: [], attentiveness: 3, familiarity: 4, directness: 3, customInstructions: "" },
  textingStyle: {
    capitalization: "normal", emoji: "some", slang: "some", length: "short",
    punctuation: "normal", doubleTexting: false, expressions: [],
  },
  voiceStyle: { voice: "en-US-Journey-F", pace: "normal", energy: "medium", delivery: "calm" },
  behavior: {
    defaultIntervention: "texts", urgency: "medium", excuseCategories: [], checkInMinutes: 20,
    allowedActions: ["text", "call", "checkin", "session"], avoid: "",
  },
  keikiAgentId: null,
  smsNumber: "",
  callNumber: "",
};

export type Template = {
  key: string;
  label: string;
  blurb: string;
  persona: PersonaInput;
  triggers: Trigger[];
  sample: { from: "me" | "them"; text: string }[];
};

export const templates: Template[] = [
  {
    key: "rebecca",
    label: "Best friend",
    blurb: "Checks you got home, calls when you're walking alone.",
    persona: {
      ...base,
      name: "Rebecca",
      avatar: "🌷",
      relationship: "best friend",
      description: "Known you forever. Always picks up.",
      purpose: "Companionship and safety check-ins",
      personality: { ...base.personality, traits: ["caring", "calm"], attentiveness: 5, familiarity: 5, directness: 2 },
      textingStyle: { ...base.textingStyle, capitalization: "lowercase", emoji: "some", expressions: ["ofc", "omg", "text me when ur in"] },
      voiceStyle: { ...base.voiceStyle, voice: "en-US-Journey-F", energy: "medium" },
      behavior: { ...base.behavior, defaultIntervention: "call", urgency: "low", excuseCategories: ["wants to catch up", "needs advice"], checkInMinutes: 20 },
    },
    triggers: [
      { phrase: "🍋", action: "call", delaySeconds: 30 },
      { phrase: "goodnight", action: "close_session", delaySeconds: 0 },
    ],
    sample: [
      { from: "me", text: "i'm walking home in like 10 mins, can you call me then?" },
      { from: "them", text: "yeah ofc!! text me when you're leaving or i'll call you in 10 ❤️" },
    ],
  },
  {
    key: "finn",
    label: "Roommate",
    blurb: "Forgot his keys again. Your easy way out.",
    persona: {
      ...base,
      name: "Finn",
      avatar: "🔑",
      relationship: "roommate",
      description: "Lovable, a bit chaotic, always locked out.",
      purpose: "Social exits and believable interruptions",
      personality: { ...base.personality, traits: ["humorous", "forgetful"], attentiveness: 2, familiarity: 4, directness: 4 },
      textingStyle: { ...base.textingStyle, capitalization: "lowercase", emoji: "some", slang: "lots", punctuation: "minimal", doubleTexting: true, expressions: ["say less", "💀", "lowkey"] },
      voiceStyle: { ...base.voiceStyle, voice: "en-US-Journey-D", pace: "fast", energy: "high" },
      behavior: { ...base.behavior, defaultIntervention: "texts", urgency: "medium", excuseCategories: ["locked out / forgot keys", "package needs signing", "landlord coming by"] },
    },
    triggers: [
      { phrase: "🍋", action: "exit_texts", delaySeconds: 20 },
      { phrase: "are you home?", action: "exit_texts", delaySeconds: 10 },
      { phrase: "did I leave my charger?", action: "urgent_text", delaySeconds: 15 },
    ],
    sample: [
      { from: "me", text: "need an out in 3 mins" },
      { from: "them", text: "say less" },
      { from: "them", text: "yo are you near home?" },
      { from: "them", text: "i forgot my keys again 💀" },
    ],
  },
  {
    key: "jordan",
    label: "Coworker",
    blurb: "Polite, plausible work interruptions.",
    persona: {
      ...base,
      name: "Jordan",
      avatar: "💼",
      relationship: "coworker",
      description: "Sits next to you. Reliable and low-drama.",
      purpose: "Professional and networking exits",
      personality: { ...base.personality, traits: ["professional", "direct"], attentiveness: 2, familiarity: 3, directness: 4 },
      textingStyle: { ...base.textingStyle, emoji: "none", slang: "none", length: "medium" },
      voiceStyle: { ...base.voiceStyle, voice: "en-US-Journey-O", energy: "medium" },
      behavior: { ...base.behavior, defaultIntervention: "texts", urgency: "medium", excuseCategories: ["quick question about tomorrow's deck", "client moved a meeting", "needs a 5-minute call"] },
    },
    triggers: [{ phrase: "🙏", action: "urgent_text", delaySeconds: 20 }],
    sample: [
      { from: "me", text: "can you pull me out of this in 5" },
      { from: "them", text: "On it." },
      { from: "them", text: "Hey, sorry to interrupt. Do you have 5 minutes for a quick call about tomorrow?" },
    ],
  },
];

export const blankPersona = (): PersonaInput => structuredClone({ ...base, name: "", avatar: "🙂" });

/** Apply a texting style to sample text so the preview updates live. */
export function styleText(text: string, s: PersonaInput["textingStyle"]): string {
  let t = text;
  if (s.emoji === "none") t = t.replace(/\s*\p{Extended_Pictographic}️?/gu, "");
  if (s.capitalization === "lowercase") t = t.toLowerCase();
  else t = t.replace(/^(\s*)([a-z])/, (_, sp, c) => sp + c.toUpperCase()).replace(/\bi\b/g, "I");
  if (s.punctuation === "minimal") t = t.replace(/[.,](?=\s|$)/g, "").replace(/!{2,}/g, "!");
  if (s.emoji === "lots" && !/\p{Extended_Pictographic}/u.test(t)) t += " 😭";
  return t.trim();
}

export const relationshipOptions = ["best friend", "friend", "roommate", "sibling", "coworker", "partner", "parent", "cousin"];
export const traitOptions = ["caring", "humorous", "calm", "professional", "energetic", "forgetful", "direct"] as const;
export const voiceOptions = [
  { id: "en-US-Journey-F", label: "Warm (F)" },
  { id: "en-US-Journey-O", label: "Bright (F)" },
  { id: "en-US-Journey-D", label: "Easygoing (M)" },
  { id: "en-US-Neural2-J", label: "Steady (M)" },
];
