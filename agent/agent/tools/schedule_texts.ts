import { defineTool } from "eve/tools";
import { z } from "zod";
import { tool } from "../lib/backend";

export default defineTool({
  description:
    "Send the user 1-3 texts from you at a future time (or right away with delay_seconds 0). Use for exits, reminders and check-ins. " +
    "Write the texts in your own texting style. Give either delay_seconds or at_local (YYYY-MM-DDTHH:MM in the user's time).",
  inputSchema: z.object({
    texts: z.array(z.string().min(1)).min(1).max(3).describe("Each item is one separate text message."),
    delay_seconds: z.number().int().min(0).optional(),
    at_local: z.string().optional(),
    spacing_seconds: z.number().int().min(5).max(600).optional().describe("Gap between texts. Default 20."),
    purpose: z.enum(["exit", "checkin", "companionship", "other"]).optional(),
  }),
  execute: (input, ctx) => tool("schedule_texts", ctx, input),
});
