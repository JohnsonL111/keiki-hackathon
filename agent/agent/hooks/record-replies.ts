import { defineHook } from "eve/hooks";
import { backend, callerFrom } from "../lib/backend";

// Save the persona's own texts so a later phone call knows what was said.
export default defineHook({
  events: {
    async "content.completed"(event, ctx) {
      if (event.data.phase !== "reply" || event.data.kind !== "text") return;
      const text = String(event.data.value ?? "").trim();
      if (!text) return;
      await backend("/reply", {
        ...callerFrom(ctx),
        text,
        dedupeKey: `reply:${ctx.session.id}:${ctx.position.line}:${ctx.position.index}`,
      }).catch((err: Error) => console.warn("could not record reply:", err.message));
    },
  },
});
