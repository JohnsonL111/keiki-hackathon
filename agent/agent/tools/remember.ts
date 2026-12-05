import { defineTool } from "eve/tools";
import { z } from "zod";
import { tool } from "../lib/backend";

export default defineTool({
  description:
    "Save a lasting preference the user told you (e.g. key 'commute', value 'walks home from the gym around 9pm Tuesdays'). Overwrites the same key. Not for one-off details.",
  inputSchema: z.object({ key: z.string().min(1).max(60), value: z.string().min(1).max(500) }),
  execute: (input, ctx) => tool("remember", ctx, input),
});
