import { Router, type IRouter } from "express";
import { machines, queue, sessions } from "../lib/store.js";
import { requireAdminAuth } from "../middlewares/adminAuth.js";

const router: IRouter = Router();

router.get("/stats", requireAdminAuth, (_req, res) => {
  const machineList = [...machines.values()];
  const machinesOnline = machineList.filter((m) => m.online).length;
  const machinesOffline = machineList.length - machinesOnline;
  const totalSlots = machineList.reduce((sum, m) => sum + m.maxSlots, 0);
  const usedSlots = machineList.reduce((sum, m) => sum + m.activeUsers, 0);
  const activeSessions = [...sessions.values()].reduce(
    (sum, s) => sum + s.sessionCount,
    0,
  );

  res.json({
    queueDepth: queue.length,
    activeSessions,
    machinesOnline,
    machinesOffline,
    totalSlots,
    usedSlots,
  });
});

export default router;
