import { defineTool } from "eve/tools";
import { z } from "zod";
import { tool } from "../lib/backend";

export default defineTool({
  description: 'Cancel a scheduled item or group by id, or pass "all" to cancel everything pending and end any active session.',
  inputSchema: z.object({ target: z.string().min(1) }),
  execute: (input, ctx) => tool("cancel", ctx, input),
});
