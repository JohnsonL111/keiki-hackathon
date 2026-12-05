import { defineDynamic, defineInstructions } from "eve/instructions";
import { backend, callerFrom } from "../lib/backend";

/**
 * Before the model runs, fetch this persona's live instructions from the backend.
 * The backend also records the inbound text and fires any discreet trigger
 * (idempotent per turn id), so a trigger works even if the model misreads it.
 */
export default defineDynamic(async (ctx) => {
  // eve turn ids ("turn_0", "turn_1", ...) repeat across sessions, so scope them to the session.
  const turnId = ctx.turn?.id ? `${ctx.session.id}:${ctx.turn.id}` : null;
  // TEMP: confirm which Keiki identity reaches eve (no secrets: attribute names only).
  const cur = ctx.session.auth.current;
  console.log("[keiki-debug]", JSON.stringify({
    session: ctx.session.id,
    authenticator: cur?.authenticator ?? null,
    principalId: cur?.principalId ?? null,
    keikiAgentId: cur?.attributes?.keikiAgentId ?? null,
    attributeKeys: cur ? Object.keys(cur.attributes ?? {}) : [],
    channel: ctx.channel?.kind ?? null,
  }));
  const text = (ctx.turn?.input ?? [])
    .map((part) => (part && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : ""))
    .join("\n");
  const caller = callerFrom(ctx);
  const result = await ctx.memo(["persona-context", turnId], () =>
    backend<{ instructions: string }>("/turn", { ...caller, turnId, text }),
  );
  return defineInstructions({ content: result.instructions });
});
