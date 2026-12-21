import { isIP } from "net";
import { Router, type IRouter, type Request, type Response } from "express";
import { randomUUID } from "crypto";
import {
  machines,
  sessions,
  settings,
  createMachineId,
  machineSummary,
} from "../lib/store.js";
import { runScheduler, terminateSession } from "../lib/scheduler.js";
import { broadcastAll } from "../lib/wsManager.js";
import { savePersistedState, removeSkippedPersistedMachine } from "../lib/persistence.js";
import { RegisterMachineBody, MachineHeartbeatBody } from "@workspace/api-zod";
import { requireAdminAuth } from "../middlewares/adminAuth.js";

const REG_TOKEN = process.env["MACHINE_REG_TOKEN"];

function isLoopbackHostname(hostname: string): boolean {
  const ip = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "::1") return true;
  if (isIP(ip) !== 4) return false;
  return ip.startsWith("127.");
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

export type RemoveMachineResult = "removed" | "not_found" | "persist_failed";

export function removeMachine(machineId: string): RemoveMachineResult {
  const machine = machines.get(machineId);
  if (!machine) return "not_found";

  const remainingMachines = [...machines.values()].filter((entry) => entry.id !== machineId);
  if (!savePersistedState(remainingMachines, settings)) return "persist_failed";

  for (const [clientId, session] of [...sessions]) {
    if (session.machineId === machineId) {
      terminateSession(clientId, "machine_offline", {
        requeue: true,
        schedule: false,
      });
    }
  }

  machines.delete(machineId);
  broadcastAll({ type: "machine_status_changed" });
  broadcastAll({ type: "queue_updated" });
  runScheduler();
  return "removed";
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

  if (!savePersistedState([...machines.values(), machine], settings)) {
    res.status(500).json({ error: "Failed to persist machine registration" });
    return;
  }

  machines.set(id, machine);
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
  const body = req.body as { token?: string };

  if (!machine) {
    if (!removeSkippedPersistedMachine(machineId, body.token)) {
      res.status(404).json({ error: "Machine not found" });
      return;
    }
    if (!savePersistedState()) {
      res.status(500).json({ error: "Failed to persist machine removal" });
      return;
    }
    res.json({ success: true, message: "Machine deregistered" });
    return;
  }

  if (body.token !== machine.token) {
    res.status(401).json({ error: "Invalid token" });
    return;
  }

  const result = removeMachine(machineId);
  if (result === "persist_failed") {
    res.status(500).json({ error: "Failed to persist machine removal" });
    return;
  }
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
