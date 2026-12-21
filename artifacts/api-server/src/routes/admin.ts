import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { timingSafeEqual } from "crypto";
import {
  createAdminToken,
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

const ADMIN_LOGIN_WINDOW_MS = 5 * 60 * 1000;
const ADMIN_LOGIN_MAX_ATTEMPTS = 10;
const adminLoginAttempts = new Map<string, { count: number; resetAt: number }>();

function adminLoginKey(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

function getAdminLoginAttempt(key: string, now: number) {
  const current = adminLoginAttempts.get(key);
  if (!current || current.resetAt <= now) return { count: 0, resetAt: now + ADMIN_LOGIN_WINDOW_MS };
  return current;
}

function adminLoginRateLimit(req: Request, res: Response, next: NextFunction): void {
  const key = adminLoginKey(req);
  const attempt = getAdminLoginAttempt(key, Date.now());
  if (attempt.count >= ADMIN_LOGIN_MAX_ATTEMPTS) {
    res.status(429).json({ error: "Too many login attempts; try again later" });
    return;
  }
  next();
}

function recordAdminLoginFailure(req: Request): void {
  const now = Date.now();
  const key = adminLoginKey(req);
  const attempt = getAdminLoginAttempt(key, now);
  adminLoginAttempts.set(key, { count: attempt.count + 1, resetAt: attempt.resetAt });
}

function clearAdminLoginFailures(req: Request): void {
  adminLoginAttempts.delete(adminLoginKey(req));
}

router.get("/admin/status", (_req, res) => {
  res.json({ configured: isAdminConfigured() });
});

router.post("/admin/login", adminLoginRateLimit, (req, res) => {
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
    recordAdminLoginFailure(req);
    res.status(401).json({ error: "Invalid password" });
    return;
  }

  clearAdminLoginFailures(req);
  res.json({ token: createAdminToken() });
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
