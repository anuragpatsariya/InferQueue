import { Router, type IRouter } from "express";
import { machines, queue, sessions } from "../lib/store.js";
import { requireAdminAuth } from "../middlewares/adminAuth.js";

const router: IRouter = Router();

router.get("/stats", requireAdminAuth, (_req, res) => {
  const machineList = [...machines.values()];
  const onlineMachines = machineList.filter((m) => m.online);
  const machinesOnline = onlineMachines.length;
  const machinesOffline = machineList.length - machinesOnline;
  const totalSlots = onlineMachines.reduce((sum, m) => sum + m.maxSlots, 0);
  const usedSlots = onlineMachines.reduce((sum, m) => sum + m.activeUsers, 0);
  const activeSessions = sessions.size;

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
