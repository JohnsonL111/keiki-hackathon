// Central configuration. Every external integration has a "mock" mode so the
// whole product can be demoed and tested locally before credentials exist.

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 8787),
  /** Public HTTPS origin of this server (needed for Twilio callbacks and the voice WebSocket). */
  publicUrl: (env.PUBLIC_URL ?? `http://localhost:${env.PORT ?? 8787}`).replace(/\/$/, ""),
  dbPath: env.DATABASE_PATH ?? "backup-network.db",
  /** Shared secret the eve agent sends on /internal/* calls. */
  internalToken: env.INTERNAL_API_TOKEN ?? "dev-internal-token",
  /** Optional bearer token for the web dashboard API. Unset = open (local demo only). */
  adminToken: env.ADMIN_TOKEN ?? "",
  webOrigin: env.WEB_ORIGIN ?? "http://localhost:5173",

  keiki: {
    apiKey: env.KEIKI_API_KEY ?? "",
    url: (env.KEIKI_URL ?? "https://onkeiki.com").replace(/\/$/, ""),
  },
  twilio: {
    accountSid: env.TWILIO_ACCOUNT_SID ?? "",
    authToken: env.TWILIO_AUTH_TOKEN ?? "",
    /** Default caller ID when a persona has no dedicated call number. */
    fromNumber: env.TWILIO_FROM_NUMBER ?? "",
  },
  anthropic: {
    /** Model for live phone conversations and generated excuse texts. */
    model: env.VOICE_MODEL ?? "claude-opus-5-5",
  },
  scheduler: {
    tickMs: Number(env.SCHEDULER_TICK_MS ?? 1000),
    /** A social exit delivered this late is worse than none: skip instead. */
    staleExitAfterMs: 10 * 60_000,
    maxAttempts: 3,
    retryDelayMs: 15_000,
  },
  /** Conversation snippets shared between text and voice expire after this long. */
  eventRetentionMs: 24 * 60 * 60_000,
};

export const keikiEnabled = () => Boolean(config.keiki.apiKey);
export const twilioEnabled = () =>
  Boolean(config.twilio.accountSid && config.twilio.authToken && config.twilio.fromNumber);
export const anthropicEnabled = () =>
  Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
