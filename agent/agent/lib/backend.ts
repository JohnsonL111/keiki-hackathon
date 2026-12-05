// Thin client for the backend service, which owns personas, scheduling, and
// every safety rule. Tools here only forward the caller identity and input.

type AuthLike = {
  session: { auth: { current: { principalId: string; attributes: Readonly<Record<string, string | readonly string[]>> } | null } };
};

export type Caller = { keikiAgentId: string | null; conversationId: string | null; personaId: string | null };

/** Keiki puts its agent id and conversation id on the session's auth (see @onkeiki/eve). */
export function callerFrom(ctx: AuthLike): Caller {
  const cur = ctx.session.auth.current;
  const agentId = cur?.attributes?.keikiAgentId;
  const isKeiki = typeof agentId === "string" && agentId.length > 0;
  return {
    keikiAgentId: isKeiki ? agentId : null,
    conversationId: isKeiki ? cur!.principalId : null,
    // Local dev TUI: talk to a specific persona with DEV_PERSONA_ID.
    personaId: isKeiki ? null : (process.env.DEV_PERSONA_ID ?? null),
  };
}

const baseUrl = () => (process.env.BACKEND_URL ?? "http://localhost:8787").replace(/\/$/, "");

export async function backend<T>(path: string, body: unknown, timeoutMs = 20_000): Promise<T> {
  const res = await fetch(`${baseUrl()}/internal${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-internal-token": process.env.INTERNAL_API_TOKEN ?? "dev-internal-token",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(`backend ${path} failed (${res.status}): ${json.error ?? "unknown error"}`);
  return json;
}

/** Call a backend tool. Failures come back as data so the persona can explain them naturally. */
export async function tool(name: string, ctx: AuthLike, input: unknown) {
  const r = await backend<{ ok: boolean; result?: unknown; error?: string }>(`/tools/${name}`, { caller: callerFrom(ctx), input });
  return r.ok ? r.result : { error: r.error };
}
