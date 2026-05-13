import app from "./app.js";
import { logger } from "./lib/logger.js";
import { createWss, setOnClientDisconnect, sendToClient, broadcastAll } from "./lib/wsManager.js";
import { startHeartbeatTimer } from "./lib/scheduler.js";
import { queue } from "./lib/store.js";
import { handleWsProxy } from "./routes/proxy.js";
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

const wss = createWss();

setOnClientDisconnect((clientId) => {
  const idx = queue.findIndex((e) => e.clientId === clientId);
  if (idx !== -1) {
    queue.splice(idx, 1);
    queue.forEach((entry, i) => {
      sendToClient(entry.clientId, {
        type: "queue_position",
        position: i + 1,
        total: queue.length,
      });
    });
    broadcastAll({ type: "queue_updated" });
    logger.info({ clientId }, "Client disconnected — removed from queue");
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

    if (url.pathname === "/api/ws") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } else if (url.pathname.startsWith("/api/proxy/")) {
      handleWsProxy(req, socket as Socket, head);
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
