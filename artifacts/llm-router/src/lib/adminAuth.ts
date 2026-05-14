import { setAuthTokenGetter } from "@workspace/api-client-react";

const STORAGE_KEY = "llm_admin_token";

let currentToken: string | null = null;

function readStoredToken(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getAdminToken(): string | null {
  return currentToken;
}

export function setAdminToken(token: string | null): void {
  currentToken = token;
  try {
    if (token) localStorage.setItem(STORAGE_KEY, token);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function initAdminAuth(): void {
  currentToken = readStoredToken();
  setAuthTokenGetter(() => currentToken);
}

export async function loginAdmin(password: string): Promise<string> {
  const res = await fetch("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    let message = `Login failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  const data = (await res.json()) as { token: string };
  setAdminToken(data.token);
  return data.token;
}

export async function verifyAdmin(): Promise<boolean> {
  const token = getAdminToken();
  if (!token) return false;
  const res = await fetch("/api/admin/verify", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    setAdminToken(null);
    return false;
  }
  return res.ok;
}

export function logoutAdmin(): void {
  setAdminToken(null);
}
