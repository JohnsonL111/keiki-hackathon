import Anthropic from "@anthropic-ai/sdk";
import { anthropicEnabled, config } from "./config.ts";

let client: Anthropic | undefined;
export const anthropic = () => (client ??= new Anthropic());

/**
 * One short completion. Server-side fallbacks are on, so a safety decline is
 * retried on a fallback model inside the same call. Returns null when no
 * Anthropic credentials are configured, so callers can use a template instead.
 */
export async function complete(system: string, user: string, opts: { maxTokens?: number; timeoutMs?: number } = {}) {
  if (!anthropicEnabled()) return null;
  const res = await anthropic().beta.messages.create(
    {
      model: config.anthropic.model,
      max_tokens: opts.maxTokens ?? 1024,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system,
      messages: [{ role: "user", content: user }],
    },
    { timeout: opts.timeoutMs ?? 20_000 },
  );
  if (res.stop_reason === "refusal") return null;
  return res.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}
