import {
  queue,
  sessions,
  machines,
  settings,
  getMachineFreeSlots,
  getLeastLoadedMachine,
} from "./store.js";
import { createHmac, randomUUID } from "crypto";
import { sendToClient, broadcastAll, isClientConnected } from "./wsManager.js";
import { logger } from "./logger.js";
import { closeSessionSockets } from "./sessionSockets.js";
import { closeSessionRequests } from "./sessionRequests.js";

const HEARTBEAT_TIMEOUT_MS = 30_000;
const HEARTBEAT_CHECK_INTERVAL_MS = 10_000;
const QUEUE_CONNECTION_GRACE_MS = 120_000;

export function buildProxyUrl(clientId: string, proxyId: string): string {
  const template = process.env["SESSION_PROXY_URL_TEMPLATE"];
  if (template) {
    return template
      .replaceAll("{sessionId}", encodeURIComponent(proxyId))
      .replaceAll("{clientId}", encodeURIComponent(proxyId));
  }
  return `/api/proxy/${encodeURIComponent(clientId)}/`;
}

function createUpstreamUserId(clientId: string, machineToken: string): string {
  return createHmac("sha256", machineToken)
    .update(clientId)
    .digest("hex")
    .slice(0, 32);
}

function notifyQueuePositions(): void {
  queue.forEach((entry, idx) => {
    sendToClient(entry.clientId, {
      type: "queue_position",
      position: idx + 1,
      total: queue.length,
    });
  });
}

export function terminateSession(
  clientId: string,
  reason: string,
  options: { requeue?: boolean; notify?: boolean; schedule?: boolean } = {},
): boolean {
  const session = sessions.get(clientId);
  if (!session) return false;

  const machine = machines.get(session.machineId);
  if (machine && machine.activeUsers > 0) machine.activeUsers -= 1;
  sessions.delete(clientId);
  closeSessionSockets(clientId);
  if (reason === "all_released" || reason === "admin_kicked" || reason === "machine_offline") {
    closeSessionRequests(clientId);
  }

  if (options.notify !== false) {
    sendToClient(clientId, {
      type: "session_expired",
      reason,
      maxAsks: settings.maxAsksPerSession,
    });
  }

  if (options.requeue && !queue.some((entry) => entry.clientId === clientId)) {
    queue.push({ clientId, joinedAt: new Date() });
  }

  notifyQueuePositions();
  broadcastAll({ type: "queue_updated" });

  if (options.schedule !== false) runScheduler();
  return true;
}

export function runScheduler(): void {
  let mutated = false;

  for (const entry of [...queue]) {
    if (sessions.has(entry.clientId)) {
      const idx = queue.findIndex((e) => e.clientId === entry.clientId);
      if (idx !== -1) queue.splice(idx, 1);
      mutated = true;
      continue;
    }

    const machine = getLeastLoadedMachine(1);
    if (!machine) break;
    if (getMachineFreeSlots(machine) < 1) break;

    const now = new Date();
    const proxyId = randomUUID();
    sessions.set(entry.clientId, {
      clientId: entry.clientId,
      machineId: machine.id,
      proxyId,
      assignedAt: now,
      askCount: 0,
      activeAsks: 0,
      sessionUserId: createUpstreamUserId(entry.clientId, machine.token),
      lastActivityAt: now,
      ...(entry.disconnectedAt ? { disconnectedAt: entry.disconnectedAt } : {}),
      closing: false,
    });
    machine.activeUsers += 1;

    const idx = queue.findIndex((e) => e.clientId === entry.clientId);
    if (idx !== -1) queue.splice(idx, 1);

    sendToClient(entry.clientId, {
      type: "session_assigned",
      proxyUrl: buildProxyUrl(entry.clientId, proxyId),
      machineName: machine.name,
      askCount: 0,
      maxAsks: settings.maxAsksPerSession,
    });

    mutated = true;
    logger.info(
      { clientId: entry.clientId, machineId: machine.id },
      "Session assigned",
    );
  }

  if (mutated) {
    notifyQueuePositions();
    broadcastAll({ type: "queue_updated" });
  }
}

export function startHeartbeatTimer(): void {
  setInterval(() => {
    const now = Date.now();
    let machinesChanged = false;
    let sessionsChanged = false;
    let queueChanged = false;

    for (let i = queue.length - 1; i >= 0; i--) {
      const entry = queue[i];
      if (isClientConnected(entry.clientId)) {
        delete entry.disconnectedAt;
        continue;
      }

      const disconnectedAt = entry.disconnectedAt ?? entry.joinedAt;
      if (now - disconnectedAt.getTime() > QUEUE_CONNECTION_GRACE_MS) {
        queue.splice(i, 1);
        queueChanged = true;
        logger.info({ clientId: entry.clientId }, "Disconnected client removed from queue");
      }
    }

    if (queueChanged) {
      notifyQueuePositions();
      broadcastAll({ type: "queue_updated" });
    }

    for (const machine of machines.values()) {
      const wasOnline = machine.online;
      machine.online = now - machine.lastSeen.getTime() < HEARTBEAT_TIMEOUT_MS;

      if (wasOnline !== machine.online) {
        machinesChanged = true;
        logger.info(
          { machineId: machine.id, online: machine.online },
          "Machine status changed",
        );

        if (!machine.online) {
          machine.activeUsers = 0;
          for (const [clientId, session] of [...sessions]) {
            if (session.machineId === machine.id) {
              terminateSession(clientId, "machine_offline", {
                requeue: true,
                schedule: false,
              });
              sessionsChanged = true;
            }
          }
        }
      }
    }

    const idleMs = settings.sessionIdleTimeoutMinutes * 60_000;
    for (const [clientId, session] of [...sessions]) {
      if (isClientConnected(clientId)) {
        delete session.disconnectedAt;
      } else if (
        session.disconnectedAt &&
        now - session.disconnectedAt.getTime() > QUEUE_CONNECTION_GRACE_MS
      ) {
        terminateSession(clientId, "disconnect_timeout", { schedule: false });
        sessionsChanged = true;
        logger.info({ clientId }, "Session expired after client disconnection grace period");
        continue;
      }

      if (session.activeAsks === 0 && now - session.lastActivityAt.getTime() > idleMs) {
        terminateSession(clientId, "idle_timeout", { schedule: false });
        sessionsChanged = true;
        logger.info({ clientId }, "Session expired after idle timeout");
      }
    }

    if (machinesChanged) broadcastAll({ type: "machine_status_changed" });
    if (machinesChanged || sessionsChanged) runScheduler();
  }, HEARTBEAT_CHECK_INTERVAL_MS);
}
