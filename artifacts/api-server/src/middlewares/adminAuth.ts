import { createHmac, timingSafeEqual } from "crypto";
import type { Request, Response, NextFunction } from "express";

const TOKEN_SCOPE = "admin-token-v1";

function adminPassword(): string {
  return process.env["ADMIN_PASSWORD"] ?? "";
}

export function isAdminConfigured(): boolean {
  return adminPassword().length > 0;
}

export function tokenForPassword(password: string): string {
  return createHmac("sha256", TOKEN_SCOPE).update(password).digest("hex");
}

export function expectedAdminToken(): string {
  return tokenForPassword(adminPassword());
}

export function verifyAdminToken(token: string | undefined): boolean {
  if (!isAdminConfigured()) return false;
  if (!token) return false;
  const expected = expectedAdminToken();
  const provided = Buffer.from(token);
  const exp = Buffer.from(expected);
  if (provided.length !== exp.length) return false;
  return timingSafeEqual(provided, exp);
}

export function extractBearerToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith("Bearer ")) return auth.slice(7);
  const header = req.headers["x-admin-token"];
  if (typeof header === "string") return header;
  return undefined;
}

export function requireAdminAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!isAdminConfigured()) {
    res.status(503).json({
      error:
        "Admin access is not configured. Set the ADMIN_PASSWORD environment variable on the API server.",
    });
    return;
  }
  const token = extractBearerToken(req);
  if (!verifyAdminToken(token)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
}
