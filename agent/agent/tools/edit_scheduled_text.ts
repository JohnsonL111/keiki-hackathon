import { defineTool } from "eve/tools";
import { z } from "zod";
import { tool } from "../lib/backend";

export default defineTool({
  description: "Rewrite a scheduled text before it goes out, e.g. to make it more urgent.",
  inputSchema: z.object({ id: z.string().min(1), text: z.string().min(1) }),
  execute: (input, ctx) => tool("edit_scheduled_text", ctx, input),
});
