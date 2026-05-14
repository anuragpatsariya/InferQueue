import { Router, type IRouter, type Request, type Response } from "express";
import { v4 as uuidv4 } from "uuid";
import {
  machines,
  sessions,
  queue,
  createMachineId,
  machineSummary,
} from "../lib/store.js";
import { runScheduler } from "../lib/scheduler.js";
import { broadcastAll, sendToClient } from "../lib/wsManager.js";
import { RegisterMachineBody, MachineHeartbeatBody } from "@workspace/api-zod";
import { requireAdminAuth } from "../middlewares/adminAuth.js";

const REG_TOKEN = process.env["MACHINE_REG_TOKEN"];

function validateMachineUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return url.protocol === "http:" || url.protocol === "https:";
}

function checkRegistrationToken(req: Request, res: Response): boolean {
  if (!REG_TOKEN) return true;
  const provided = req.headers["x-registration-token"];
  if (provided !== REG_TOKEN) {
    res.status(401).json({ error: "Invalid or missing registration token" });
    return false;
  }
  return true;
}

const router: IRouter = Router();

router.get("/machines", requireAdminAuth, (_req, res) => {
  const list = [...machines.values()].map(machineSummary);
  res.json(list);
});

router.get("/machines/:machineId/status", (req, res) => {
  const { machineId } = req.params;
  const machine = machines.get(machineId);

  if (!machine) {
    res.status(404).json({ error: "Machine not found" });
    return;
  }

  const headerToken = req.headers["x-machine-token"];
  const queryToken = req.query["token"];
  const token =
    typeof headerToken === "string"
      ? headerToken
      : typeof queryToken === "string"
        ? queryToken
        : undefined;

  if (!token || token !== machine.token) {
    res.status(401).json({ error: "Invalid token" });
    return;
  }

  res.json(machineSummary(machine));
});

router.post("/machines", (req, res) => {
  if (!checkRegistrationToken(req, res)) return;

  const parsed = RegisterMachineBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }

  const { name, openWebUIUrl, maxSlots } = parsed.data;

  if (!validateMachineUrl(openWebUIUrl)) {
    res
      .status(400)
      .json({ error: "openWebUIUrl must be a valid http or https URL" });
    return;
  }

  const id = createMachineId();
  const token = uuidv4();
  const now = new Date();

  const machine = {
    id,
    name,
    openWebUIUrl,
    maxSlots,
    activeUsers: 0,
    cpuPercent: 0,
    memPercent: 0,
    online: true,
    lastSeen: now,
    registeredAt: now,
    token,
  };

  machines.set(id, machine);
  broadcastAll({ type: "machine_status_changed" });

  res.status(201).json({
    machine: machineSummary(machine),
    token,
  });
});

router.delete("/machines/:machineId", (req, res) => {
  const { machineId } = req.params;
  const machine = machines.get(machineId);

  if (!machine) {
    res.status(404).json({ error: "Machine not found" });
    return;
  }

  const body = req.body as { token?: string };
  if (body.token !== machine.token) {
    res.status(401).json({ error: "Invalid token" });
    return;
  }

  for (const [clientId, session] of sessions) {
    if (session.machineId === machineId) {
      sessions.delete(clientId);
      sendToClient(clientId, { type: "session_expired", reason: "machine_offline" });
      queue.push({ clientId, joinedAt: new Date(), activeSessions: 0 });
    }
  }

  machines.delete(machineId);
  broadcastAll({ type: "machine_status_changed" });
  broadcastAll({ type: "queue_updated" });
  runScheduler();
  res.json({ success: true, message: "Machine deregistered" });
});

router.post("/machines/:machineId/heartbeat", (req, res) => {
  const { machineId } = req.params;
  const machine = machines.get(machineId);

  if (!machine) {
    res.status(404).json({ error: "Machine not found" });
    return;
  }

  const parsed = MachineHeartbeatBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid heartbeat body" });
    return;
  }

  const { token, cpuPercent, memPercent, activeUsers: reportedActiveUsers } = parsed.data;
  if (token !== machine.token) {
    res.status(401).json({ error: "Invalid token" });
    return;
  }

  const wasOnline = machine.online;
  machine.lastSeen = new Date();
  machine.online = true;
  if (cpuPercent !== undefined) machine.cpuPercent = cpuPercent;
  if (memPercent !== undefined) machine.memPercent = memPercent;
  if (reportedActiveUsers !== undefined) {
    machine.activeUsers = Math.max(machine.activeUsers, reportedActiveUsers);
  }

  if (!wasOnline) {
    broadcastAll({ type: "machine_status_changed" });
    runScheduler();
  }

  res.json({ success: true });
});

export default router;
