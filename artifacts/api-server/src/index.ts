import app from "./app.js";
import { logger } from "./lib/logger.js";
import { createWss, setOnClientDisconnect, sendToClient } from "./lib/wsManager.js";
import { startHeartbeatTimer, buildProxyUrl } from "./lib/scheduler.js";
import { queue, sessions, machines, settings } from "./lib/store.js";
import { handleWsProxy, isSessionProxyHost } from "./routes/proxy.js";
import { loadPersistedState } from "./lib/persistence.js";
import type { Socket } from "net";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

loadPersistedState();

if (!process.env["SESSION_PROXY_URL_TEMPLATE"]) {
  logger.warn(
    "SESSION_PROXY_URL_TEMPLATE is not set; using the legacy /api/proxy path, which is incompatible with Open WebUI's root-relative URLs outside development",
  );
}

const wss = createWss();

wss.on("connection", (_ws, req) => {
  try {
    const url = new URL(req.url ?? "", "http://localhost");
    const clientId = url.searchParams.get("clientId");
    if (!clientId) return;

    const session = sessions.get(clientId);
    if (session) {
      delete session.disconnectedAt;
      const machine = machines.get(session.machineId);
      sendToClient(clientId, {
        type: "session_assigned",
        proxyUrl: buildProxyUrl(clientId, session.proxyId),
        machineName: machine?.name ?? "Unknown",
        askCount: session.askCount,
        maxAsks: settings.maxAsksPerSession,
      });
      return;
    }

    const queueIdx = queue.findIndex((entry) => entry.clientId === clientId);
    if (queueIdx !== -1) {
      delete queue[queueIdx].disconnectedAt;
      sendToClient(clientId, {
        type: "queue_position",
        position: queueIdx + 1,
        total: queue.length,
      });
    } else {
      sendToClient(clientId, { type: "state_reset" });
    }
  } catch {
    // State resynchronization is best-effort; the primary connection handler remains authoritative.
  }
});

setOnClientDisconnect((clientId) => {
  const disconnectedAt = new Date();
  const entry = queue.find((candidate) => candidate.clientId === clientId);
  const session = sessions.get(clientId);
  if (entry) entry.disconnectedAt = disconnectedAt;
  if (session) session.disconnectedAt = disconnectedAt;
  if (entry || session) {
    logger.info({ clientId }, "Client disconnected; starting reconnection grace period");
  }
});

const server = app.listen(port, (err?: Error) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }
  logger.info({ port }, "Server listening");
  startHeartbeatTimer();
});

server.on("upgrade", (req, socket, head) => {
  try {
    const url = new URL(req.url ?? "", "http://localhost");

    if (url.pathname.startsWith("/api/proxy/") || isSessionProxyHost(req.headers.host)) {
      handleWsProxy(req, socket as Socket, head);
    } else if (url.pathname === "/api/ws") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } else {
      socket.destroy();
    }
  } catch {
    socket.destroy();
  }
});

server.on("error", (err) => {
  logger.error({ err }, "Server error");
  process.exit(1);
});
