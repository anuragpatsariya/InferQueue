import { Router, type IRouter } from "express";
import { queue, sessions, settings, createClientId } from "../lib/store.js";
import { runScheduler, buildProxyUrl } from "../lib/scheduler.js";
import { sendToClient, broadcastAll } from "../lib/wsManager.js";
import { requireAdminAuth } from "../middlewares/adminAuth.js";

const router: IRouter = Router();

function notifyQueuePositions(): void {
  queue.forEach((entry, i) => {
    sendToClient(entry.clientId, {
      type: "queue_position",
      position: i + 1,
      total: queue.length,
    });
  });
}

router.get("/queue", requireAdminAuth, (_req, res) => {
  const result = queue.map((entry, idx) => ({
    clientId: entry.clientId,
    position: idx + 1,
    joinedAt: entry.joinedAt.toISOString(),
  }));
  res.json(result);
});

router.post("/queue/join", (req, res) => {
  const body = req.body as { clientId?: string };
  const clientId = body?.clientId ?? createClientId();

  if (typeof clientId !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(clientId)) {
    res.status(400).json({ error: "clientId must be a lowercase hostname-safe identifier" });
    return;
  }

  const existingSession = sessions.get(clientId);
  if (existingSession) {
    res.json({
      clientId,
      position: 0,
      alreadyAssigned: true,
      proxyUrl: buildProxyUrl(clientId, existingSession.proxyId),
      askCount: existingSession.askCount,
      maxAsks: settings.maxAsksPerSession,
    });
    return;
  }

  const queueIdx = queue.findIndex((e) => e.clientId === clientId);
  if (queueIdx !== -1) {
    res.json({ clientId, position: queueIdx + 1, alreadyAssigned: false });
    return;
  }

  queue.push({ clientId, joinedAt: new Date() });
  const position = queue.length;

  sendToClient(clientId, {
    type: "queue_position",
    position,
    total: queue.length,
  });
  broadcastAll({ type: "queue_updated" });
  runScheduler();

  const assignedSession = sessions.get(clientId);
  if (assignedSession) {
    res.json({
      clientId,
      position: 0,
      alreadyAssigned: true,
      proxyUrl: buildProxyUrl(clientId, assignedSession.proxyId),
      askCount: assignedSession.askCount,
      maxAsks: settings.maxAsksPerSession,
    });
    return;
  }

  const currentIdx = queue.findIndex((e) => e.clientId === clientId);
  res.json({
    clientId,
    position: currentIdx === -1 ? position : currentIdx + 1,
    alreadyAssigned: false,
  });
});

router.delete("/queue/:clientId", (req, res) => {
  const { clientId } = req.params;
  const idx = queue.findIndex((e) => e.clientId === clientId);

  if (idx === -1) {
    res.status(404).json({ error: "Client not found in queue" });
    return;
  }

  queue.splice(idx, 1);
  sendToClient(clientId, { type: "queue_removed" });
  notifyQueuePositions();
  broadcastAll({ type: "queue_updated" });

  res.json({ success: true, message: "Removed from queue" });
});

export default router;
