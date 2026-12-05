import { defineTool } from "eve/tools";
import { z } from "zod";
import { tool } from "../lib/backend";

export default defineTool({
  description: "Delete a saved preference when the user asks you to forget it.",
  inputSchema: z.object({ key: z.string().min(1) }),
  execute: (input, ctx) => tool("forget", ctx, input),
});
