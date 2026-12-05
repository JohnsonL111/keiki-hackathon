import { defineDynamic, defineInstructions } from "eve/instructions";
import { backend, callerFrom } from "../lib/backend";

/**
 * Before the model runs, fetch this persona's live instructions from the backend.
 * The backend also records the inbound text and fires any discreet trigger
 * (idempotent per turn id), so a trigger works even if the model misreads it.
 */
export default defineDynamic(async (ctx) => {
  const turnId = ctx.turn?.id ?? null;
  const text = (ctx.turn?.input ?? [])
    .map((part) => (part && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : ""))
    .join("\n");
  const caller = callerFrom(ctx);
  const result = await ctx.memo(["persona-context", turnId], () =>
    backend<{ instructions: string }>("/turn", { ...caller, turnId, text }),
  );
  return defineInstructions({ content: result.instructions });
});
