import { Router, type IRouter } from "express";
import { queue, sessions, createClientId } from "../lib/store.js";
import { runScheduler, buildProxyUrl } from "../lib/scheduler.js";
import { sendToClient, broadcastAll } from "../lib/wsManager.js";
import { requireAdminAuth } from "../middlewares/adminAuth.js";

const router: IRouter = Router();

router.get("/queue", requireAdminAuth, (_req, res) => {
  const result = queue.map((entry, idx) => ({
    clientId: entry.clientId,
    position: idx + 1,
    joinedAt: entry.joinedAt.toISOString(),
    activeSessions: entry.activeSessions,
  }));
  res.json(result);
});

router.post("/queue/join", (req, res) => {
  const body = req.body as { clientId?: string };
  const clientId = body?.clientId ?? createClientId();

  const existingSession = sessions.get(clientId);
  if (existingSession) {
    res.json({
      clientId,
      position: 0,
      alreadyAssigned: true,
      proxyUrl: buildProxyUrl(clientId),
    });
    return;
  }

  const queueIdx = queue.findIndex((e) => e.clientId === clientId);
  if (queueIdx !== -1) {
    res.json({ clientId, position: queueIdx + 1, alreadyAssigned: false });
    return;
  }

  queue.push({ clientId, joinedAt: new Date(), activeSessions: 0 });
  const position = queue.length;

  sendToClient(clientId, {
    type: "queue_position",
    position,
    total: queue.length,
  });
  broadcastAll({ type: "queue_updated" });
  runScheduler();

  res.json({ clientId, position, alreadyAssigned: false });
});

router.delete("/queue/:clientId", (req, res) => {
  const { clientId } = req.params;
  const idx = queue.findIndex((e) => e.clientId === clientId);

  if (idx === -1) {
    res.status(404).json({ error: "Client not found in queue" });
    return;
  }

  queue.splice(idx, 1);

  queue.forEach((entry, i) => {
    sendToClient(entry.clientId, {
      type: "queue_position",
      position: i + 1,
      total: queue.length,
    });
  });
  broadcastAll({ type: "queue_updated" });

  res.json({ success: true, message: "Removed from queue" });
});

export default router;
