// Mirrors the backend's persona schema (server/src/personas.ts).

export type Trait = "caring" | "humorous" | "calm" | "professional" | "energetic" | "forgetful" | "direct";
export type Action = "text" | "call" | "checkin" | "session";

export type PersonaInput = {
  name: string;
  avatar: string;
  relationship: string;
  description: string;
  purpose: string;
  personality: {
    traits: Trait[];
    attentiveness: number;
    familiarity: number;
    directness: number;
    customInstructions: string;
  };
  textingStyle: {
    capitalization: "lowercase" | "normal";
    emoji: "none" | "some" | "lots";
    slang: "none" | "some" | "lots";
    length: "short" | "medium";
    punctuation: "minimal" | "normal";
    doubleTexting: boolean;
    expressions: string[];
  };
  voiceStyle: {
    voice: string;
    pace: "slow" | "normal" | "fast";
    energy: "low" | "medium" | "high";
    delivery: "calm" | "urgent";
  };
  behavior: {
    defaultIntervention: "text" | "texts" | "call";
    urgency: "low" | "medium" | "high";
    excuseCategories: string[];
    checkInMinutes: number;
    allowedActions: Action[];
    avoid: string;
  };
  keikiAgentId: string | null;
  smsNumber: string;
  callNumber: string;
};

export type Session = {
  id: string;
  personaId: string;
  kind: string;
  description: string;
  status: "active" | "completed" | "canceled" | "expired";
  expectedEndAt: number | null;
  createdAt: number;
  closedAt: number | null;
};

export type Persona = PersonaInput & { id: string; activeSession?: Session | null };

export type Trigger = { phrase: string; action: "call" | "exit_texts" | "urgent_text" | "close_session"; delaySeconds: number };

export type Intervention = {
  id: string;
  personaId: string;
  sessionId: string | null;
  groupId: string;
  kind: "text" | "call" | "checkin_text" | "checkin_call" | "trusted_notify";
  purpose: string;
  body: string;
  runAt: number;
  status: "scheduled" | "running" | "done" | "failed" | "canceled" | "skipped";
  condition: string;
  lastError: string | null;
  executedAt: number | null;
};

export type User = { id: string; name: string; phone: string; timezone: string; onboarded: boolean };
export type Integrations = { keiki: boolean; twilio: boolean; anthropic: boolean };
export type Contact = { id: string; name: string; phone: string; verified: boolean };
