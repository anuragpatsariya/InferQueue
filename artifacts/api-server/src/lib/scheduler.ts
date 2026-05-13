import {
  queue,
  sessions,
  machines,
  getMachineFreeSlots,
  getLeastLoadedMachine,
} from "./store.js";
import { sendToClient, broadcastAll } from "./wsManager.js";
import { logger } from "./logger.js";

const MAX_SESSIONS_PER_CLIENT = 2;
const HEARTBEAT_TIMEOUT_MS = 30_000;
const HEARTBEAT_CHECK_INTERVAL_MS = 10_000;

export function buildProxyUrl(clientId: string): string {
  return `/api/proxy/${encodeURIComponent(clientId)}/`;
}

export function runScheduler(): void {
  let mutated = false;

  for (const entry of [...queue]) {
    if (entry.activeSessions >= MAX_SESSIONS_PER_CLIENT) continue;

    const slotsNeeded = MAX_SESSIONS_PER_CLIENT - entry.activeSessions;
    const machine = getLeastLoadedMachine(1);
    if (!machine) break;

    const available = getMachineFreeSlots(machine);
    const grant = Math.min(slotsNeeded, available, MAX_SESSIONS_PER_CLIENT);
    if (grant <= 0) break;

    const existing = sessions.get(entry.clientId);
    if (existing) {
      existing.sessionCount += grant;
      machine.activeUsers += grant;
    } else {
      sessions.set(entry.clientId, {
        clientId: entry.clientId,
        machineId: machine.id,
        sessionCount: grant,
        assignedAt: new Date(),
      });
      machine.activeUsers += grant;
    }

    const idx = queue.findIndex((e) => e.clientId === entry.clientId);
    if (idx !== -1) queue.splice(idx, 1);

    const proxyUrl = buildProxyUrl(entry.clientId);
    sendToClient(entry.clientId, {
      type: "session_assigned",
      proxyUrl,
      sessionCount: grant,
      machineName: machine.name,
    });

    mutated = true;
    logger.info(
      { clientId: entry.clientId, machineId: machine.id, grant },
      "Session assigned",
    );
  }

  if (mutated) {
    queue.forEach((entry, idx) => {
      sendToClient(entry.clientId, {
        type: "queue_position",
        position: idx + 1,
        total: queue.length,
      });
    });
    broadcastAll({ type: "queue_updated" });
  }
}

export function startHeartbeatTimer(): void {
  setInterval(() => {
    const now = Date.now();
    let changed = false;

    for (const machine of machines.values()) {
      const wasOnline = machine.online;
      machine.online =
        now - machine.lastSeen.getTime() < HEARTBEAT_TIMEOUT_MS;

      if (wasOnline !== machine.online) {
        changed = true;
        logger.info(
          { machineId: machine.id, online: machine.online },
          "Machine status changed",
        );

        if (!machine.online) {
          machine.activeUsers = 0;
          for (const [clientId, session] of sessions) {
            if (session.machineId === machine.id) {
              sessions.delete(clientId);
              sendToClient(clientId, {
                type: "session_expired",
                reason: "machine_offline",
              });
              queue.push({
                clientId,
                joinedAt: new Date(),
                activeSessions: 0,
              });
            }
          }
        }
      }
    }

    if (changed) {
      broadcastAll({ type: "machine_status_changed" });
      broadcastAll({ type: "queue_updated" });
      runScheduler();
    }
  }, HEARTBEAT_CHECK_INTERVAL_MS);
}
