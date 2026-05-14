import { Router, type IRouter } from "express";
import { timingSafeEqual } from "crypto";
import {
  expectedAdminToken,
  extractBearerToken,
  isAdminConfigured,
  requireAdminAuth,
  tokenForPassword,
} from "../middlewares/adminAuth.js";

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

// Re-export helper for tests / future use
export { extractBearerToken };
export default router;
