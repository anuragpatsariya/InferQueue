import fs from "fs";
import type { IncomingMessage, ServerResponse } from "http";
import net from "net";
import tls from "tls";
import https from "https";
import http from "http";
import { sessions, machines, settings, type MachineRecord, type SessionRecord } from "../lib/store.js";
import { sendToClient } from "../lib/wsManager.js";
import { terminateSession } from "../lib/scheduler.js";
import { trackSessionSocket } from "../lib/sessionSockets.js";
import { trackSessionRequest } from "../lib/sessionRequests.js";
import { logger } from "../lib/logger.js";
import type { Socket } from "net";

const ASK_PATHS = new Set([
  "/api/chat/completions",
  "/api/v1/chat/completions",
  "/api/v1/messages",
  "/openai/chat/completions",
  "/openai/v1/chat/completions",
  "/ollama/api/chat",
  "/ollama/api/generate",
]);

const proxyTlsCaFile = process.env["PROXY_TLS_CA_FILE"];
const proxyTlsCa = proxyTlsCaFile
  ? [...tls.rootCertificates, fs.readFileSync(proxyTlsCaFile, "utf8")]
  : undefined;

function normalizePath(url: string): string {
  const path = url.split("?", 1)[0] ?? "/";
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

function proxyHostSuffixes(): string[] {
  const template = process.env["SESSION_PROXY_URL_TEMPLATE"];
  if (
    !template ||
    (!template.includes("{sessionId}") && !template.includes("{clientId}"))
  ) {
    return [];
  }
  try {
    const sample = new URL(
      template.replaceAll("{sessionId}", "client").replaceAll("{clientId}", "client"),
    );
    const prefix = `${sample.hostname.split(".", 1)[0]}.`;
    if (!sample.hostname.startsWith(prefix)) return [];
    const configured = sample.hostname.slice("client".length);
    const suffixes = [configured];
    if (process.env.NODE_ENV !== "production") {
      for (const local of [".localhost", ".lvh.me"])
        if (!suffixes.includes(local)) suffixes.push(local);
    }
    return suffixes;
  } catch {
    return [];
  }
}

export function isSessionProxyHost(hostHeader: string | undefined): boolean {
  return proxyIdFromHost(hostHeader) !== null;
}

function proxyIdFromHost(hostHeader: string | undefined): string | null {
  const suffixes = proxyHostSuffixes();
  if (!hostHeader || suffixes.length === 0) return null;
  const hostname = hostHeader.split(":", 1)[0]?.toLowerCase();
  const suffix = suffixes.find((candidate) =>
    hostname.endsWith(candidate.toLowerCase()),
  );
  if (!suffix) return null;
  const proxyId = hostname.slice(0, -suffix.length);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(proxyId)
  ) {
    return null;
  }
  try {
    return decodeURIComponent(proxyId);
  } catch {
    return null;
  }
}

function extractProxyParts(
  req: IncomingMessage,
): { clientId: string; rest: string; hostMode: boolean } | null {
  const hostProxyId = proxyIdFromHost(req.headers.host);
  if (hostProxyId) {
    return { clientId: hostProxyId, rest: req.url ?? "/", hostMode: true };
  }

  const match = (req.url ?? "").match(/^\/api\/proxy\/([^/?#]+)(\/[^?#]*)?(\?.*)?$/);
  if (!match) return null;
  const rest = (match[2] ?? "/") + (match[3] ?? "");
  return { clientId: decodeURIComponent(match[1]), rest, hostMode: false };
}

interface Resolved {
  targetBase: URL;
  machine: MachineRecord;
  session: SessionRecord;
}

function resolveSession(key: string, hostMode: boolean): Resolved | null {
  const session = hostMode
    ? [...sessions.values()].find((candidate) => candidate.proxyId === key)
    : sessions.get(key);
  if (!session) return null;
  const machine = machines.get(session.machineId);
  if (!machine || !machine.online) return null;
  let target: URL;
  try {
    target = new URL(machine.openWebUIUrl);
  } catch {
    return null;
  }
  return { targetBase: target, machine, session };
}

function writeJson(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function isAskRequest(method: string | undefined, rest: string): boolean {
  return method === "POST" && ASK_PATHS.has(normalizePath(rest));
}

function publicOrigin(req: IncomingMessage): string {
  const protoHeader = req.headers["x-forwarded-proto"];
  const socketEncrypted = "encrypted" in req.socket && req.socket.encrypted;
  const proto = typeof protoHeader === "string"
    ? protoHeader.split(",", 1)[0].trim()
    : socketEncrypted
      ? "https"
      : "http";
  return `${proto}://${req.headers.host ?? "localhost"}`;
}

function rewriteSetCookie(value: string | string[]): string | string[] {
  const rewrite = (cookie: string) => cookie.replace(/;\s*domain=[^;]*/gi, "");
  return Array.isArray(value) ? value.map(rewrite) : rewrite(value);
}

function rewriteLocation(
  value: string,
  targetBase: URL,
  req: IncomingMessage,
): string {
  try {
    const location = new URL(value, targetBase);
    if (location.origin !== targetBase.origin) return value;
    return `${publicOrigin(req)}${location.pathname}${location.search}${location.hash}`;
  } catch {
    return value;
  }
}

function rewriteResponseHeaders(
  headers: http.IncomingHttpHeaders,
  targetBase: URL,
  req: IncomingMessage,
): http.OutgoingHttpHeaders {
  const rewritten: http.OutgoingHttpHeaders = { ...headers };

  if (rewritten["set-cookie"]) {
    rewritten["set-cookie"] = rewriteSetCookie(rewritten["set-cookie"] as string | string[]);
  }

  if (rewritten.location && typeof rewritten.location === "string") {
    rewritten.location = rewriteLocation(rewritten.location, targetBase, req);
  }

  delete rewritten["x-frame-options"];

  const csp = rewritten["content-security-policy"];
  if (typeof csp === "string") {
    const parentOrigin = process.env["ROUTER_PUBLIC_ORIGIN"] ?? "*";
    const frameDirective = `frame-ancestors 'self' ${parentOrigin}`;
    rewritten["content-security-policy"] = /(?:^|;)\s*frame-ancestors\s/i.test(csp)
      ? csp.replace(/(?:^|;)\s*frame-ancestors\s+[^;]+/i, `; ${frameDirective}`)
      : `${csp}; ${frameDirective}`;
  }

  return rewritten;
}

function stripSpoofableHeaders(headers: NodeJS.Dict<string | string[]>): void {
  delete headers["x-machine-access-token"];
  delete headers["x-router-client-id"];
  delete headers["x-user-email"];
  delete headers["x-user-name"];
}

function identityHeaders(sessionUserId: string, machine: MachineRecord): Record<string, string> {
  return {
    "x-machine-access-token": machine.token,
    "x-user-email": `user-${sessionUserId}@llm-router.local`,
    "x-user-name": `Guest-${sessionUserId.slice(0, 8)}`,
  };
}

function prepareHttpHeaders(
  req: IncomingMessage,
  targetBase: URL,
  machine: MachineRecord,
  sessionUserId: string,
): NodeJS.Dict<string | string[]> {
  const headers: NodeJS.Dict<string | string[]> = { ...req.headers } as NodeJS.Dict<string | string[]>;
  headers["host"] = targetBase.host;
  delete headers["origin"];
  delete headers["x-forwarded-for"];
  delete headers["referer"];
  for (const hopByHop of [
    "connection",
    "proxy-connection",
    "keep-alive",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
  ]) {
    delete headers[hopByHop];
  }
  stripSpoofableHeaders(headers);
  Object.assign(headers, identityHeaders(sessionUserId, machine));
  return headers;
}

function registerAsk(clientId: string, session: SessionRecord): { allowed: boolean; finalAsk: boolean } {
  if (session.closing || session.askCount >= settings.maxAsksPerSession) {
    return { allowed: false, finalAsk: false };
  }

  session.askCount += 1;
  session.activeAsks += 1;
  session.lastActivityAt = new Date();
  const finalAsk = session.askCount >= settings.maxAsksPerSession;
  if (finalAsk) session.closing = true;

  sendToClient(clientId, {
    type: "ask_update",
    askCount: session.askCount,
    maxAsks: settings.maxAsksPerSession,
  });

  return { allowed: true, finalAsk };
}

export function handleHttpProxy(
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const parts = extractProxyParts(req);

  if (!parts) {
    writeJson(res, 400, { error: "Bad proxy URL" });
    return;
  }

  const { clientId: proxyKey, rest } = parts;
  const resolved = resolveSession(proxyKey, parts.hostMode);

  if (!resolved) {
    writeJson(res, 403, { error: "No active session or machine unavailable" });
    return;
  }

  const { targetBase, machine, session } = resolved;
  const clientId = session.clientId;
  const isAsk = isAskRequest(req.method, rest);
  if (isAsk) {
    const result = registerAsk(clientId, session);
    if (!result.allowed) {
      writeJson(res, 429, {
        error: `Ask limit reached. Join the queue again for a new session.`,
        askCount: session.askCount,
        maxAsks: settings.maxAsksPerSession,
      });
      return;
    }
  }

  const isHttps = targetBase.protocol === "https:";
  const agent = isHttps ? https : http;
  const port = targetBase.port
    ? parseInt(targetBase.port)
    : isHttps
      ? 443
      : 80;

  const tlsInsecure = process.env["PROXY_TLS_INSECURE"] === "true";
  const options = {
    hostname: targetBase.hostname,
    port,
    path: rest,
    method: req.method ?? "GET",
    headers: prepareHttpHeaders(req, targetBase, machine, session.sessionUserId),
    ...(isHttps && tlsInsecure ? { rejectUnauthorized: false } : {}),
    ...(isHttps && proxyTlsCa ? { ca: proxyTlsCa } : {}),
  };

  let askSettled = false;
  const settleAsk = () => {
    if (!isAsk || askSettled) return;
    askSettled = true;
    session.activeAsks = Math.max(0, session.activeAsks - 1);
    if (
      session.closing &&
      session.activeAsks === 0 &&
      sessions.get(clientId) === session
    ) {
      terminateSession(clientId, "ask_limit_reached");
    }
  };

  let upstreamResponse: IncomingMessage | undefined;
  let proxyReq: http.ClientRequest | undefined;
  res.once("close", () => {
    if (res.writableEnded) return;
    upstreamResponse?.destroy();
    proxyReq?.destroy();
  });

  proxyReq = agent.request(options, (proxyRes) => {
    upstreamResponse = proxyRes;
    const responseHeaders = rewriteResponseHeaders(proxyRes.headers, targetBase, req);
    res.writeHead(proxyRes.statusCode ?? 200, responseHeaders);
    proxyRes.pipe(res);

    proxyRes.once("close", () => {
      if (!proxyRes.complete && !res.destroyed) res.destroy();
    });

    if (isAsk) {
      proxyRes.on("data", () => {
        session.lastActivityAt = new Date();
      });
      proxyRes.once("end", settleAsk);
      proxyRes.once("close", settleAsk);
    }
  });

  trackSessionRequest(clientId, proxyReq, res);

  proxyReq.on("error", (err) => {
    settleAsk();
    logger.error({ err, clientId, machineId: machine.id }, "HTTP proxy error");
    if (!res.headersSent && !res.destroyed) {
      writeJson(res, 502, { error: "Proxy error: " + err.message });
    } else if (!res.destroyed) {
      res.destroy();
    }
  });

  if (req.method !== "GET" && req.method !== "HEAD") {
    req.pipe(proxyReq, { end: true });
  } else {
    proxyReq.end();
  }
}

export function handleWsProxy(
  req: IncomingMessage,
  socket: Socket,
  head: Buffer,
): void {
  const parts = extractProxyParts(req);

  if (!parts) {
    socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
    socket.destroy();
    return;
  }

  const { clientId: proxyKey, rest } = parts;
  const resolved = resolveSession(proxyKey, parts.hostMode);

  if (!resolved) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }

  const { targetBase, machine, session } = resolved;
  const clientId = session.clientId;
  trackSessionSocket(clientId, socket);
  const isHttps = targetBase.protocol === "https:";
  const targetPort = targetBase.port
    ? parseInt(targetBase.port)
    : isHttps
      ? 443
      : 80;

  const tlsInsecure = process.env["PROXY_TLS_INSECURE"] === "true";
  const connectFn = isHttps
    ? (port: number, host: string, cb: () => void) =>
        tls.connect(
          {
            host,
            port,
            ...(net.isIP(host) ? {} : { servername: host }),
            rejectUnauthorized: !tlsInsecure,
            ...(proxyTlsCa ? { ca: proxyTlsCa } : {}),
          },
          cb,
        )
    : (port: number, host: string, cb: () => void) =>
        net.connect(port, host, cb);

  const upstream = connectFn(targetPort, targetBase.hostname, () => {
    const rewrittenHeaders: NodeJS.Dict<string | string[]> = { ...req.headers } as NodeJS.Dict<string | string[]>;
    rewrittenHeaders["host"] = targetBase.host;
    rewrittenHeaders["origin"] = targetBase.origin;
    delete rewrittenHeaders["referer"];
    stripSpoofableHeaders(rewrittenHeaders);
    Object.assign(rewrittenHeaders, identityHeaders(session.sessionUserId, machine));

    const headerLines = Object.entries(rewrittenHeaders)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : (v ?? "")}`)
      .join("\r\n");

    const requestLine = `${req.method ?? "GET"} ${rest} HTTP/${req.httpVersion}\r\n`;
    upstream.write(requestLine + headerLines + "\r\n\r\n");
    if (head.length > 0) upstream.write(head);

    socket.pipe(upstream as unknown as Socket);
    (upstream as unknown as Socket).pipe(socket);
  });

  upstream.on("error", (err) => {
    logger.error({ err, clientId, machineId: machine.id }, "WS proxy connect error");
    socket.destroy();
  });
  socket.on("error", () => (upstream as unknown as Socket).destroy());
  socket.on("close", () => (upstream as unknown as Socket).destroy());
  (upstream as unknown as Socket).on("close", () => socket.destroy());
}
