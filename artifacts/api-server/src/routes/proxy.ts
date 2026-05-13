import type { IncomingMessage, ServerResponse } from "http";
import https from "https";
import http from "http";
import { sessions, machines } from "../lib/store.js";
import { logger } from "../lib/logger.js";

function extractClientId(url: string): { clientId: string; rest: string } | null {
  const match = url.match(/^\/api\/proxy\/([^/]+)(\/.*)?$/);
  if (!match) return null;
  return { clientId: match[1], rest: match[2] ?? "/" };
}

export function handleHttpProxy(req: IncomingMessage, res: ServerResponse): void {
  const clientId = extractClientId(req.url ?? "")?.clientId ?? null;
  const rest = extractClientId(req.url ?? "")?.rest ?? "/";

  if (!clientId) {
    res.writeHead(400);
    res.end("Bad request");
    return;
  }

  const session = sessions.get(clientId);
  if (!session) {
    res.writeHead(403);
    res.end(JSON.stringify({ error: "No active session" }));
    return;
  }

  const machine = machines.get(session.machineId);
  if (!machine || !machine.online) {
    res.writeHead(503);
    res.end(JSON.stringify({ error: "Machine unavailable" }));
    return;
  }

  let target: URL;
  try {
    target = new URL(machine.openWebUIUrl);
  } catch {
    res.writeHead(502);
    res.end(JSON.stringify({ error: "Invalid machine URL" }));
    return;
  }

  const isHttps = target.protocol === "https:";
  const agent = isHttps ? https : http;
  const port = target.port ? parseInt(target.port) : isHttps ? 443 : 80;

  const headers = { ...req.headers };
  headers["host"] = target.host;
  delete headers["origin"];

  const options = {
    hostname: target.hostname,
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
    logger.error({ err, clientId, machineId: session.machineId }, "Proxy error");
    if (!res.headersSent) {
      res.writeHead(502);
      res.end(JSON.stringify({ error: "Proxy error: " + err.message }));
    }
  });

  if (req.method !== "GET" && req.method !== "HEAD") {
    req.pipe(proxyReq, { end: true });
  } else {
    proxyReq.end();
  }
}
