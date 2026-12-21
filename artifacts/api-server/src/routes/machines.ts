import { Router, type IRouter, type Request, type Response } from "express";
import { randomUUID } from "crypto";
import {
  machines,
  sessions,
  createMachineId,
  machineSummary,
} from "../lib/store.js";
import { runScheduler, terminateSession } from "../lib/scheduler.js";
import { broadcastAll } from "../lib/wsManager.js";
import { savePersistedState } from "../lib/persistence.js";
import { RegisterMachineBody, MachineHeartbeatBody } from "@workspace/api-zod";
import { requireAdminAuth } from "../middlewares/adminAuth.js";

const REG_TOKEN = process.env["MACHINE_REG_TOKEN"];

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "[::1]" ||
    normalized === "::1" ||
    normalized.startsWith("127.")
  );
}

function validateMachineUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  if (url.protocol !== "http:") return false;
  return (
    process.env["ALLOW_INSECURE_MACHINE_HTTP"] === "true" ||
    isLoopbackHostname(url.hostname)
  );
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

export function removeMachine(machineId: string): boolean {
  const machine = machines.get(machineId);
  if (!machine) return false;

  for (const [clientId, session] of [...sessions]) {
    if (session.machineId === machineId) {
      terminateSession(clientId, "machine_offline", {
        requeue: true,
        schedule: false,
      });
    }
  }

  machines.delete(machineId);
  savePersistedState();
  broadcastAll({ type: "machine_status_changed" });
  broadcastAll({ type: "queue_updated" });
  runScheduler();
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
      .json({ error: "openWebUIUrl must be HTTPS, or loopback HTTP unless ALLOW_INSECURE_MACHINE_HTTP=true" });
    return;
  }

  const id = createMachineId();
  const token = randomUUID();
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
  savePersistedState();
  broadcastAll({ type: "machine_status_changed" });
  runScheduler();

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

  removeMachine(machineId);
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

  const { token, cpuPercent, memPercent } = parsed.data;
  if (token !== machine.token) {
    res.status(401).json({ error: "Invalid token" });
    return;
  }

  const wasOnline = machine.online;
  machine.lastSeen = new Date();
  machine.online = true;
  if (cpuPercent !== undefined) machine.cpuPercent = cpuPercent;
  if (memPercent !== undefined) machine.memPercent = memPercent;

  if (!wasOnline) {
    broadcastAll({ type: "machine_status_changed" });
    runScheduler();
  }

  res.json({ success: true });
});

export default router;
