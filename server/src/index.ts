import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { config, anthropicEnabled, keikiEnabled, twilioEnabled } from "./config.ts";
import { openDb } from "./db.ts";
import { createApp } from "./app.ts";
import { startScheduler, stopScheduler } from "./scheduler.ts";
import { verifyCallSig } from "./delivery.ts";
import { handleRelaySocket } from "./voice.ts";

openDb();
const app = createApp();

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`backend listening on :${info.port} (public ${config.publicUrl})`);
  console.log(
    `integrations: keiki=${keikiEnabled() ? "live" : "mock"} twilio=${twilioEnabled() ? "live" : "mock"} anthropic=${anthropicEnabled() ? "live" : "off (templates)"}`,
  );
});

// Twilio ConversationRelay connects here for live calls.
const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const callId = url.searchParams.get("callId") ?? "";
  if (url.pathname !== "/voice/relay" || !verifyCallSig(callId, url.searchParams.get("sig") ?? "")) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => handleRelaySocket(ws, callId));
});

startScheduler();

const shutdown = () => {
  stopScheduler();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
