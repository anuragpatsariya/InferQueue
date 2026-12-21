import { Router, type IRouter } from "express";
import { sessions, machines, settings } from "../lib/store.js";
import { terminateSession, buildProxyUrl } from "../lib/scheduler.js";
import { requireAdminAuth } from "../middlewares/adminAuth.js";

const router: IRouter = Router();

router.get("/sessions", requireAdminAuth, (_req, res) => {
  const result = [...sessions.values()].map((s) => {
    const machine = machines.get(s.machineId);
    return {
      clientId: s.clientId,
      machineId: s.machineId,
      machineName: machine?.name ?? "Unknown",
      assignedAt: s.assignedAt.toISOString(),
      lastActivityAt: s.lastActivityAt.toISOString(),
      askCount: s.askCount,
      maxAsks: settings.maxAsksPerSession,
      proxyUrl: buildProxyUrl(s.clientId, s.proxyId),
    };
  });
  res.json(result);
});

router.post("/sessions/:clientId/release", (req, res) => {
  const { clientId } = req.params;
  const body = req.body as { wantsMore?: boolean };
  const wantsMore = body?.wantsMore === true;

  if (!sessions.has(clientId)) {
    res.status(404).json({ error: "No active session for this client" });
    return;
  }

  terminateSession(clientId, "all_released", { requeue: wantsMore });

  res.json({
    requeued: wantsMore,
    message: wantsMore
      ? "Session released. You have been re-added to the queue."
      : "Session released.",
  });
});

router.post("/sessions/:clientId/kick", requireAdminAuth, (req, res) => {
  const { clientId } = req.params;
  const body = (req.body ?? {}) as { requeue?: boolean };
  const requeue = body.requeue === true;

  if (!terminateSession(String(clientId), "admin_kicked", { requeue })) {
    res.status(404).json({ error: "No active session for this client" });
    return;
  }

  res.json({
    success: true,
    message: requeue ? "Session ended and client requeued" : "Session ended",
  });
});

export default router;
