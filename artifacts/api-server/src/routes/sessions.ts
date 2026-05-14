import { Router, type IRouter } from "express";
import { sessions, machines, queue } from "../lib/store.js";
import { runScheduler, buildProxyUrl } from "../lib/scheduler.js";
import { sendToClient, broadcastAll } from "../lib/wsManager.js";
import { requireAdminAuth } from "../middlewares/adminAuth.js";

const router: IRouter = Router();

router.get("/sessions", requireAdminAuth, (_req, res) => {
  const result = [...sessions.values()].map((s) => {
    const machine = machines.get(s.machineId);
    return {
      clientId: s.clientId,
      machineId: s.machineId,
      machineName: machine?.name ?? "Unknown",
      sessionCount: s.sessionCount,
      assignedAt: s.assignedAt.toISOString(),
      proxyUrl: buildProxyUrl(s.clientId),
    };
  });
  res.json(result);
});

router.post("/sessions/:clientId/release", (req, res) => {
  const { clientId } = req.params;
  const body = req.body as { wantsMore?: boolean };
  const wantsMore = body?.wantsMore === true;

  const session = sessions.get(clientId);

  if (!session) {
    res.status(404).json({ error: "No active session for this client" });
    return;
  }

  const machine = machines.get(session.machineId);
  session.sessionCount = Math.max(0, session.sessionCount - 1);
  if (machine && machine.activeUsers > 0) {
    machine.activeUsers--;
  }

  let requeued = false;
  let message = "Session released";

  if (session.sessionCount <= 0) {
    sessions.delete(clientId);

    if (wantsMore) {
      queue.push({ clientId, joinedAt: new Date(), activeSessions: 0 });
      requeued = true;
      message = "Session released. You have been re-added to the queue.";
      sendToClient(clientId, {
        type: "queue_position",
        position: queue.length,
        total: queue.length,
      });
      broadcastAll({ type: "queue_updated" });
    } else {
      message = "All sessions released.";
      sendToClient(clientId, { type: "session_expired", reason: "all_released" });
    }
    runScheduler();
  } else {
    message = `Session released. ${session.sessionCount} chat(s) still active.`;
    runScheduler();
  }

  res.json({
    sessionCount: session.sessionCount,
    requeued,
    message,
  });
});

export default router;
