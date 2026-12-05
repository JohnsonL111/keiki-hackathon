import { defineTool } from "eve/tools";
import { z } from "zod";
import { tool } from "../lib/backend";

export default defineTool({
  description:
    "Text one of the user's verified trusted contacts right now. ONLY when the user explicitly asks you to reach that person for help. " +
    "This is not emergency services; still tell the user to call 911 if they're in danger.",
  inputSchema: z.object({ contact_id: z.string().min(1), message: z.string().min(1).max(500) }),
  execute: (input, ctx) => tool("alert_trusted_contact", ctx, input),
});
