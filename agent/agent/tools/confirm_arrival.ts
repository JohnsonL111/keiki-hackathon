import { defineTool } from "eve/tools";
import { z } from "zod";
import { tool } from "../lib/backend";

export default defineTool({
  description: "The user arrived safely or the plan is over. Completes the active session and cancels its remaining check-ins.",
  inputSchema: z.object({}),
  execute: (input, ctx) => tool("confirm_arrival", ctx, input),
});
