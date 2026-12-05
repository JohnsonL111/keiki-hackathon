import { defineTool } from "eve/tools";
import { z } from "zod";
import { tool } from "../lib/backend";

export default defineTool({
  description:
    "Phone the user (a real incoming call from you) after a delay or at a local time. The reason is your private context for the call, " +
    "e.g. 'follow up on the locked-out-without-keys texts' or 'keep them company while they walk home'.",
  inputSchema: z.object({
    reason: z.string().min(1),
    delay_seconds: z.number().int().min(0).optional(),
    at_local: z.string().optional(),
    purpose: z.enum(["exit", "checkin", "companionship", "other"]).optional(),
  }),
  execute: (input, ctx) => tool("schedule_call", ctx, input),
});
