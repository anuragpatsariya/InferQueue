import { Router, type IRouter } from "express";
import { timingSafeEqual } from "crypto";
import {
  expectedAdminToken,
  extractBearerToken,
  isAdminConfigured,
  requireAdminAuth,
  tokenForPassword,
} from "../middlewares/adminAuth.js";
import { machines, settings, sessions } from "../lib/store.js";
import { runScheduler, terminateSession } from "../lib/scheduler.js";
import { savePersistedState } from "../lib/persistence.js";
import { broadcastAll } from "../lib/wsManager.js";
import { removeMachine } from "./machines.js";

const router: IRouter = Router();

router.get("/admin/status", (_req, res) => {
  res.json({ configured: isAdminConfigured() });
});

router.post("/admin/login", (req, res) => {
  if (!isAdminConfigured()) {
    res.status(503).json({
      error:
        "Admin access is not configured. Set the ADMIN_PASSWORD environment variable on the API server.",
    });
    return;
  }

  const body = (req.body ?? {}) as { password?: unknown };
  const password = typeof body.password === "string" ? body.password : "";

  const expected = expectedAdminToken();
  const candidate = tokenForPassword(password);
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    res.status(401).json({ error: "Invalid password" });
    return;
  }

  res.json({ token: expected });
});

router.get("/admin/verify", requireAdminAuth, (_req, res) => {
  res.json({ ok: true });
});

router.get("/admin/settings", requireAdminAuth, (_req, res) => {
  res.json(settings);
});

router.put("/admin/settings", requireAdminAuth, (req, res) => {
  const body = (req.body ?? {}) as {
    maxAsksPerSession?: unknown;
    sessionIdleTimeoutMinutes?: unknown;
  };

  const maxAsks = Number(body.maxAsksPerSession);
  const idleMinutes = Number(body.sessionIdleTimeoutMinutes);

  if (!Number.isInteger(maxAsks) || maxAsks < 1 || maxAsks > 100) {
    res.status(400).json({ error: "maxAsksPerSession must be an integer from 1 to 100" });
    return;
  }
  if (!Number.isInteger(idleMinutes) || idleMinutes < 1 || idleMinutes > 1440) {
    res.status(400).json({ error: "sessionIdleTimeoutMinutes must be an integer from 1 to 1440" });
    return;
  }

  const previousMaxAsks = settings.maxAsksPerSession;
  const nextSettings = {
    maxAsksPerSession: maxAsks,
    sessionIdleTimeoutMinutes: idleMinutes,
  };
  if (!savePersistedState([...machines.values()], nextSettings)) {
    res.status(500).json({ error: "Failed to persist runtime settings" });
    return;
  }

  settings.maxAsksPerSession = maxAsks;
  settings.sessionIdleTimeoutMinutes = idleMinutes;
  broadcastAll({
    type: "settings_updated",
    maxAsks,
    sessionIdleTimeoutMinutes: idleMinutes,
  });

  let sessionsEnded = false;
  if (maxAsks < previousMaxAsks) {
    for (const session of [...sessions.values()]) {
      if (!session.closing && session.askCount >= maxAsks) {
        if (session.activeAsks === 0) {
          terminateSession(session.clientId, "ask_limit_reached", { schedule: false });
          sessionsEnded = true;
        } else {
          session.closing = true;
        }
      }
    }
  }
  if (sessionsEnded) runScheduler();

  res.json(settings);
});

router.delete("/admin/machines/:machineId", requireAdminAuth, (req, res) => {
  const result = removeMachine(String(req.params.machineId));
  if (result === "not_found") {
    res.status(404).json({ error: "Machine not found" });
    return;
  }
  if (result === "persist_failed") {
    res.status(500).json({ error: "Failed to persist machine removal" });
    return;
  }
  res.json({ success: true, message: "Machine removed" });
});

export { extractBearerToken };
export default router;
