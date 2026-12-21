import type { Socket } from "net";

const sessionSockets = new Map<string, Set<Socket>>();

export function trackSessionSocket(clientId: string, socket: Socket): void {
  let sockets = sessionSockets.get(clientId);
  if (!sockets) {
    sockets = new Set();
    sessionSockets.set(clientId, sockets);
  }
  sockets.add(socket);

  socket.once("close", () => {
    const current = sessionSockets.get(clientId);
    if (!current) return;
    current.delete(socket);
    if (current.size === 0) sessionSockets.delete(clientId);
  });
}

export function closeSessionSockets(clientId: string): void {
  const sockets = sessionSockets.get(clientId);
  if (!sockets) return;
  sessionSockets.delete(clientId);
  for (const socket of sockets) {
    socket.destroy();
  }
}
