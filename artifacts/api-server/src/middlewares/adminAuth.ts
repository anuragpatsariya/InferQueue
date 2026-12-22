import { createHash, createHmac, randomBytes } from "crypto";
import type { Request, Response, NextFunction } from "express";

const TOKEN_SCOPE = "admin-token-v1";
const ADMIN_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

const adminTokenExpiry = new Map<string, number>();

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

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function pruneExpiredTokens(now: number): void {
  for (const [hash, expiresAt] of adminTokenExpiry) {
    if (expiresAt <= now) adminTokenExpiry.delete(hash);
  }
}

export function createAdminToken(): string {
  const now = Date.now();
  pruneExpiredTokens(now);
  const token = randomBytes(32).toString("base64url");
  adminTokenExpiry.set(hashToken(token), now + ADMIN_TOKEN_TTL_MS);
  return token;
}

export function verifyAdminToken(token: string | undefined): boolean {
  if (!isAdminConfigured()) return false;
  if (!token) return false;
  const now = Date.now();
  const expiresAt = adminTokenExpiry.get(hashToken(token));
  if (!expiresAt) return false;
  if (expiresAt <= now) {
    adminTokenExpiry.delete(hashToken(token));
    return false;
  }
  return true;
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
