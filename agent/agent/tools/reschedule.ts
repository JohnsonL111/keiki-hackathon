import { defineTool } from "eve/tools";
import { z } from "zod";
import { tool } from "../lib/backend";

export default defineTool({
  description:
    "Move something already scheduled instead of creating a new one. target is an item id or a group id (a group moves together, keeping its spacing). " +
    "Give one of: shift_minutes (e.g. 60 = an hour later, -5 = sooner), delay_seconds from now, or at_local.",
  inputSchema: z.object({
    target: z.string().min(1),
    shift_minutes: z.number().optional(),
    delay_seconds: z.number().int().min(0).optional(),
    at_local: z.string().optional(),
  }),
  execute: (input, ctx) => tool("reschedule", ctx, input),
});
