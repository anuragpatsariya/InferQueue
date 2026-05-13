import { WebSocketServer, type WebSocket } from "ws";

const clientSockets = new Map<string, Set<WebSocket>>();

export function registerWs(clientId: string, ws: WebSocket): void {
  if (!clientSockets.has(clientId)) {
    clientSockets.set(clientId, new Set());
  }
  clientSockets.get(clientId)!.add(ws);

  ws.on("close", () => {
    const set = clientSockets.get(clientId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) clientSockets.delete(clientId);
    }
  });
}

export function sendToClient(clientId: string, event: object): void {
  const sockets = clientSockets.get(clientId);
  if (!sockets) return;
  const msg = JSON.stringify(event);
  for (const ws of sockets) {
    if (ws.readyState === ws.OPEN) {
      ws.send(msg);
    }
  }
}

export function broadcastAll(event: object): void {
  const msg = JSON.stringify(event);
  for (const [, sockets] of clientSockets) {
    for (const ws of sockets) {
      if (ws.readyState === ws.OPEN) {
        ws.send(msg);
      }
    }
  }
}

let _wss: WebSocketServer | null = null;

export function createWss(): WebSocketServer {
  _wss = new WebSocketServer({ noServer: true });
  _wss.on("connection", (ws, req) => {
    try {
      const url = new URL(req.url ?? "", "http://localhost");
      const clientId = url.searchParams.get("clientId");
      if (clientId) {
        registerWs(clientId, ws);
        ws.send(JSON.stringify({ type: "connected", clientId }));
      }
    } catch {
    }
  });
  return _wss;
}

export function getWss(): WebSocketServer | null {
  return _wss;
}
