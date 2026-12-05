import { defineAgent } from "eve";
import { anthropic } from "eve/models/anthropic";

export default defineAgent({
  // Reads ANTHROPIC_API_KEY.
  model: anthropic("claude-opus-5-5"),
  // Texting replies should be quick; tool planning is simple.
  reasoning: "low",
});
