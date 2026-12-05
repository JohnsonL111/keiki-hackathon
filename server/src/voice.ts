import type Anthropic from "@anthropic-ai/sdk";
import type { WebSocket } from "ws";
import { anthropicEnabled, config } from "./config.ts";
import { get, now, run } from "./db.ts";
import { recentEvents, recordEvent, renderEvents } from "./events.ts";
import { anthropic } from "./llm.ts";
import { describeVoiceStyle, getPersona, personaCharacterPrompt, type Persona } from "./personas.ts";
import type { Intervention } from "./interventions.ts";
import { markUserActivity } from "./conversations.ts";
import { activeSessionForPersona } from "./sessions.ts";

/** First words the persona says when the user picks up. Kept short so the call starts fast. */
export function callGreeting(p: Persona, iv: Pick<Intervention, "kind" | "purpose">): string {
  if (iv.kind === "checkin_call") return "Hey, it's me. Just checking you got there okay?";
  if (iv.purpose === "exit") {
    // Calling right after unanswered exit texts: pick up the same thread.
    const textedRecently = recentEvents(p.id, 5).some(
      (e) => e.channel === "text" && e.direction === "out" && now() - e.created_at < 15 * 60_000,
    );
    if (textedRecently) return "Hey, did you see my texts?";
    return p.behavior.urgency === "high" ? "Hey, sorry, are you free? I kind of need you." : "Hey! Sorry, is now a bad time?";
  }
  return "Hey you! Okay I'm here, talk to me.";
}

export function voiceSystemPrompt(p: Persona, callContext: string): string {
  const session = activeSessionForPersona(p.id);
  return [
    personaCharacterPrompt(p),
    "",
    "You are on a live phone call with the user. Everything you write is spoken aloud by a text-to-speech voice.",
    describeVoiceStyle(p.voiceStyle),
    "Talk like a real person on the phone: one to three short sentences per turn, no lists, no emoji, no stage directions, no markdown.",
    "The user may be standing next to other people. Stay in character and keep any cover story consistent with what you already texted.",
    "Never reveal that the call is a planned exit, and never mention schedules, apps, or AI unless the user directly and sincerely asks whether you are an AI. If they do, say honestly that you're their AI contact.",
    "Do not invent medical emergencies, accidents, or anything frightening.",
    "If the user says they are in real danger or need emergency help, drop the cover story: tell them to call 911 now, keep them talking calmly, and remind them they can text you to alert their trusted contact.",
    "When the user wants to hang up or the conversation is clearly over, say a short goodbye and end your reply with [hangup].",
    "",
    `Why you're calling: ${callContext || "to chat"}`,
    session ? `Active plan: ${session.kind.replace("_", " ")} - ${session.description}` : "",
    "",
    "Recent texts and calls between you two (oldest first):",
    renderEvents(recentEvents(p.id, 20), p.name),
  ].join("\n");
}

type RelayMessage =
  | { type: "setup"; callSid: string }
  | { type: "prompt"; voicePrompt: string; last?: boolean }
  | { type: "interrupt"; utteranceUntilInterrupt: string }
  | { type: "dtmf"; digit: string }
  | { type: "error"; description: string };

/**
 * Twilio ConversationRelay bridge: Twilio does speech-to-text and text-to-speech;
 * this socket receives the user's words and streams back the persona's reply.
 */
export function handleRelaySocket(ws: WebSocket, callId: string) {
  const call = get<{ persona_id: string; context: string }>("SELECT persona_id, context FROM calls WHERE id = ?", callId);
  const persona = call ? getPersona(call.persona_id) : undefined;
  if (!call || !persona) {
    ws.close(1008, "unknown call");
    return;
  }
  const system = voiceSystemPrompt(persona, call.context);
  const history: Anthropic.MessageParam[] = [];
  let current: AbortController | null = null;
  let partial = "";

  const send = (msg: object) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));

  async function respond(userText: string) {
    current?.abort();
    const controller = new AbortController();
    current = controller;
    history.push({ role: "user", content: userText });
    partial = "";

    if (!anthropicEnabled()) {
      const fallback = "Sorry, I'm getting a bad signal. I'll text you!";
      send({ type: "text", token: fallback, last: true });
      history.push({ role: "assistant", content: fallback });
      return;
    }
    try {
      const stream = anthropic().beta.messages.stream(
        {
          model: config.anthropic.model,
          max_tokens: 400,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort: "low" },
          system,
          messages: history,
        },
        { signal: controller.signal },
      );
      let hangup = false;
      for await (const ev of stream) {
        if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
          let token = ev.delta.text;
          if ((partial + token).includes("[hangup]")) {
            hangup = true;
            token = token.replace(/\[?hangup\]?/g, "");
          }
          partial += token;
          if (token) send({ type: "text", token, last: false });
        }
      }
      send({ type: "text", token: "", last: true });
      const said = partial.replace("[hangup]", "").trim();
      history.push({ role: "assistant", content: said || "..." });
      recordEvent(persona!.id, "voice", "out", said);
      if (hangup) setTimeout(() => send({ type: "end" }), 3000);
    } catch (err) {
      if (controller.signal.aborted) return; // user interrupted
      console.error("[voice] model error", err);
      send({ type: "text", token: "Sorry, you cut out for a sec. What were you saying?", last: true });
      history.push({ role: "assistant", content: "Sorry, you cut out for a sec. What were you saying?" });
    } finally {
      if (current === controller) current = null;
    }
  }

  ws.on("message", (raw) => {
    let msg: RelayMessage;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    switch (msg.type) {
      case "setup":
        run("UPDATE calls SET status = 'in-progress' WHERE id = ?", callId);
        break;
      case "prompt":
        if (msg.last === false || !msg.voicePrompt?.trim()) return;
        recordEvent(persona.id, "voice", "in", msg.voicePrompt);
        markUserActivity(persona.id, persona.userId);
        void respond(msg.voicePrompt);
        break;
      case "interrupt": {
        current?.abort();
        // Keep only what the user actually heard.
        const heard = msg.utteranceUntilInterrupt ?? "";
        if (heard) history.push({ role: "assistant", content: heard });
        break;
      }
      case "error":
        console.error("[voice] relay error", msg.description);
        break;
    }
  });

  ws.on("close", () => {
    current?.abort();
    run("UPDATE calls SET status = 'ended', ended_at = ? WHERE id = ? AND ended_at IS NULL", now(), callId);
  });
}
