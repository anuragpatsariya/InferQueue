import type { IncomingMessage, ServerResponse } from "http";
import net from "net";
import tls from "tls";
import https from "https";
import http from "http";
import { sessions, machines } from "../lib/store.js";
import { logger } from "../lib/logger.js";
import type { Socket } from "net";

function extractProxyParts(
  url: string,
): { clientId: string; rest: string } | null {
  const match = url.match(/^\/api\/proxy\/([^/?#]+)(\/[^?#]*)?(\?.*)?$/);
  if (!match) return null;
  const rest = (match[2] ?? "/") + (match[3] ?? "");
  return { clientId: decodeURIComponent(match[1]), rest };
}

interface Resolved {
  targetBase: URL;
  machineId: string;
}

function resolveSession(clientId: string): Resolved | null {
  const session = sessions.get(clientId);
  if (!session) return null;
  const machine = machines.get(session.machineId);
  if (!machine || !machine.online) return null;
  let target: URL;
  try {
    target = new URL(machine.openWebUIUrl);
  } catch {
    return null;
  }
  return { targetBase: target, machineId: machine.id };
}

export function handleHttpProxy(
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const parts = extractProxyParts(req.url ?? "");

  if (!parts) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Bad proxy URL" }));
    return;
  }

  const { clientId, rest } = parts;
  const resolved = resolveSession(clientId);

  if (!resolved) {
    res.writeHead(403, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({ error: "No active session or machine unavailable" }),
    );
    return;
  }

  const { targetBase, machineId } = resolved;
  const isHttps = targetBase.protocol === "https:";
  const agent = isHttps ? https : http;
  const port = targetBase.port
    ? parseInt(targetBase.port)
    : isHttps
      ? 443
      : 80;

  const headers = { ...req.headers };
  headers["host"] = targetBase.host;
  delete headers["origin"];
  delete headers["x-forwarded-for"];

  const options = {
    hostname: targetBase.hostname,
    port,
    path: rest,
    method: req.method ?? "GET",
    headers,
  };

  const proxyReq = agent.request(options, (proxyRes) => {
    const responseHeaders = { ...proxyRes.headers };
    res.writeHead(proxyRes.statusCode ?? 200, responseHeaders);
    proxyRes.pipe(res);
  });

  proxyReq.on("error", (err) => {
    logger.error({ err, clientId, machineId }, "HTTP proxy error");
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Proxy error: " + err.message }));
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
  const parts = extractProxyParts(req.url ?? "");

  if (!parts) {
    socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
    socket.destroy();
    return;
  }

  const { clientId, rest } = parts;
  const resolved = resolveSession(clientId);

  if (!resolved) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }

  const { targetBase, machineId } = resolved;
  const isHttps = targetBase.protocol === "https:";
  const targetPort = targetBase.port
    ? parseInt(targetBase.port)
    : isHttps
      ? 443
      : 80;

  const tlsInsecure = process.env["PROXY_TLS_INSECURE"] === "true";
  const connectFn = isHttps
    ? (port: number, host: string, cb: () => void) =>
        tls.connect({ host, port, rejectUnauthorized: !tlsInsecure }, cb)
    : (port: number, host: string, cb: () => void) =>
        net.connect(port, host, cb);

  const upstream = connectFn(targetPort, targetBase.hostname, () => {
    const rewrittenHeaders = { ...req.headers, host: targetBase.host };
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
    logger.error({ err, clientId, machineId }, "WS proxy connect error");
    socket.destroy();
  });
  socket.on("error", () => (upstream as unknown as Socket).destroy());
  socket.on("close", () => (upstream as unknown as Socket).destroy());
  (upstream as unknown as Socket).on("close", () => socket.destroy());
}
