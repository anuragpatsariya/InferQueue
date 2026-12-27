import fs from "fs";
import http from "http";
import https from "https";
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

function validateProductionConfig(): void {
  if (process.env["NODE_ENV"] !== "production") return;

  const missing = [
    "ADMIN_PASSWORD",
    "MACHINE_REG_TOKEN",
    "SESSION_PROXY_URL_TEMPLATE",
    "ROUTER_PUBLIC_ORIGIN",
  ].filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`Production configuration missing required values: ${missing.join(", ")}`);
  }

  const sessionTemplate = process.env["SESSION_PROXY_URL_TEMPLATE"] ?? "";
  const publicOrigin = process.env["ROUTER_PUBLIC_ORIGIN"] ?? "";
  const placeholder = sessionTemplate.includes("{sessionId}")
    ? "{sessionId}"
    : sessionTemplate.includes("{clientId}")
      ? "{clientId}"
      : null;
  if (!sessionTemplate.startsWith("https://")) {
    throw new Error("SESSION_PROXY_URL_TEMPLATE must use https in production");
  }
  if (!placeholder) {
    throw new Error("SESSION_PROXY_URL_TEMPLATE must contain {sessionId} or {clientId} in production");
  }
  try {
    const probe = new URL(sessionTemplate.replaceAll(placeholder, "session-id"));
    if (!probe.hostname.startsWith("session-id.")) {
      throw new Error("placeholder must be the first hostname label");
    }
  } catch (error) {
    throw new Error(
      `SESSION_PROXY_URL_TEMPLATE must place ${placeholder} in the first hostname label in production`,
      { cause: error },
    );
  }
  if (!publicOrigin.startsWith("https://")) {
    throw new Error("ROUTER_PUBLIC_ORIGIN must use https in production");
  }
  try {
    new URL(publicOrigin);
  } catch (error) {
    throw new Error("ROUTER_PUBLIC_ORIGIN must be a valid URL in production", { cause: error });
  }
  if (process.env["ALLOW_INSECURE_MACHINE_HTTP"] === "true") {
    throw new Error("ALLOW_INSECURE_MACHINE_HTTP must not be enabled in production");
  }
  if (process.env["PROXY_TLS_INSECURE"] === "true") {
    throw new Error("PROXY_TLS_INSECURE must not be enabled in production; configure PROXY_TLS_CA_FILE instead");
  }
}

validateProductionConfig();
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

function createServer(): http.Server | https.Server {
  const certFile = process.env["TLS_CERT_FILE"];
  const keyFile = process.env["TLS_KEY_FILE"];
  if (!certFile && !keyFile) return http.createServer(app);
  if (!certFile || !keyFile) {
    throw new Error("TLS_CERT_FILE and TLS_KEY_FILE must be configured together");
  }
  return https.createServer(
    {
      cert: fs.readFileSync(certFile),
      key: fs.readFileSync(keyFile),
      minVersion: "TLSv1.2",
    },
    app,
  );
}

const server = createServer();
const listenHost =
  process.env["LISTEN_HOST"] ??
  (process.env.NODE_ENV === "development" ? "127.0.0.1" : undefined);
const onListening = () => {
  logger.info(
    { port, host: listenHost, tls: server instanceof https.Server },
    "Server listening",
  );
  startHeartbeatTimer();
};

if (listenHost) {
  server.listen(port, listenHost, onListening);
} else {
  server.listen(port, onListening);
}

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
