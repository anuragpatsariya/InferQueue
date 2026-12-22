#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";

const {
  ROUTER_URL,
  REGISTRATION_TOKEN,
  PUBLIC_URL,
  OPEN_WEBUI_URL = "http://127.0.0.1:3000",
  MACHINE_NAME = os.hostname(),
  MAX_SLOTS = "1",
  LISTEN_HOST = "0.0.0.0",
  LISTEN_PORT = "3100",
  STATE_FILE = path.resolve(process.cwd(), ".llm-host-agent-state.json"),
  TLS_CERT_FILE,
  TLS_KEY_FILE,
} = process.env;

for (const [name, value] of Object.entries({ ROUTER_URL, PUBLIC_URL })) {
  if (!value) {
    console.error(`${name} is required`);
    process.exit(1);
  }
}

const routerUrl = ROUTER_URL.replace(/\/+$/, "");
const publicUrl = new URL(PUBLIC_URL).toString();
const openWebUIUrl = new URL(OPEN_WEBUI_URL);
const maxSlots = Math.max(1, Number.parseInt(MAX_SLOTS, 10) || 1);

function loadTlsOptions() {
  if (!TLS_CERT_FILE && !TLS_KEY_FILE) return null;
  if (!TLS_CERT_FILE || !TLS_KEY_FILE) {
    throw new Error("TLS_CERT_FILE and TLS_KEY_FILE must be configured together");
  }
  if (new URL(PUBLIC_URL).protocol !== "https:") {
    throw new Error("PUBLIC_URL must use https when the host agent terminates TLS");
  }
  return {
    cert: fs.readFileSync(TLS_CERT_FILE),
    key: fs.readFileSync(TLS_KEY_FILE),
    minVersion: "TLSv1.2",
  };
}

const agentTlsOptions = loadTlsOptions();

function createAgentServer(handler) {
  return agentTlsOptions
    ? https.createServer(agentTlsOptions, handler)
    : http.createServer(handler);
}

function log(message, extra = {}) {
  console.log(JSON.stringify({ time: new Date().toISOString(), message, ...extra }));
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return null;
  }
}

function saveState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.chmodSync(STATE_FILE, 0o600);
}

async function registerMachine() {
  const response = await fetch(`${routerUrl}/api/machines`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(REGISTRATION_TOKEN ? { "x-registration-token": REGISTRATION_TOKEN } : {}),
    },
    body: JSON.stringify({
      name: MACHINE_NAME,
      openWebUIUrl: publicUrl,
      maxSlots,
    }),
  });

  if (!response.ok) {
    throw new Error(`registration failed: HTTP ${response.status} ${await response.text()}`);
  }

  const data = await response.json();
  const state = { machineId: data.machine.id, machineToken: data.token, publicUrl };
  saveState(state);
  log("machine registered", { machineId: state.machineId });
  return state;
}

async function deregisterMachine(state) {
  const response = await fetch(`${routerUrl}/api/machines/${encodeURIComponent(state.machineId)}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: state.machineToken }),
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`deregistration failed: HTTP ${response.status} ${await response.text()}`);
  }
}

let cpuSample = null;
function getCpuPercent() {
  const cpus = os.cpus();
  const current = cpus.reduce(
    (acc, cpu) => {
      acc.idle += cpu.times.idle;
      acc.total += Object.values(cpu.times).reduce((sum, n) => sum + n, 0);
      return acc;
    },
    { idle: 0, total: 0 },
  );

  if (!cpuSample) {
    cpuSample = current;
    return 0;
  }

  const idleDelta = current.idle - cpuSample.idle;
  const totalDelta = current.total - cpuSample.total;
  cpuSample = current;
  if (totalDelta <= 0) return 0;
  return Math.min(100, Math.max(0, 100 * (1 - idleDelta / totalDelta)));
}

function getMemPercent() {
  return Math.min(100, Math.max(0, 100 * (1 - os.freemem() / os.totalmem())));
}

async function sendHeartbeat(state) {
  const response = await fetch(`${routerUrl}/api/machines/${encodeURIComponent(state.machineId)}/heartbeat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token: state.machineToken,
      cpuPercent: Number(getCpuPercent().toFixed(1)),
      memPercent: Number(getMemPercent().toFixed(1)),
    }),
  });
  return response;
}

async function restoreOrRegister() {
  for (;;) {
    const existing = loadState();
    try {
      if (existing?.machineId && existing?.machineToken) {
        if (existing.publicUrl !== publicUrl) {
          log("public URL changed; re-registering machine", { machineId: existing.machineId });
          await deregisterMachine(existing);
          return await registerMachine();
        }
        const heartbeat = await sendHeartbeat(existing);
        if (heartbeat.ok) {
          log("restored machine registration", { machineId: existing.machineId });
          return existing;
        }
        if (heartbeat.status !== 404) {
          throw new Error(`heartbeat failed: HTTP ${heartbeat.status} ${await heartbeat.text()}`);
        }
        log("stored machine no longer exists; registering again");
      }
      return await registerMachine();
    } catch (error) {
      log("router registration unavailable; retrying", { error: String(error) });
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

function targetOptions() {
  const isHttps = openWebUIUrl.protocol === "https:";
  return {
    isHttps,
    hostname: openWebUIUrl.hostname,
    port: openWebUIUrl.port ? Number(openWebUIUrl.port) : isHttps ? 443 : 80,
  };
}

function authorized(req, state) {
  return req.headers["x-machine-access-token"] === state.machineToken;
}

function prepareHeaders(req, state) {
  const headers = { ...req.headers };
  delete headers["x-machine-access-token"];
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
  headers.host = openWebUIUrl.host;
  if (headers.origin || headers.upgrade) {
    headers.origin = openWebUIUrl.origin;
  }

  const email = headers["x-user-email"];
  const name = headers["x-user-name"];
  if (typeof email !== "string" || typeof name !== "string") return null;

  headers["x-user-email"] = email;
  headers["x-user-name"] = name;
  headers["x-forwarded-for"] = req.socket.remoteAddress ?? "";
  return headers;
}

function rewriteResponseHeaders(headers) {
  const rewritten = { ...headers };
  if (typeof rewritten.location === "string") {
    try {
      const location = new URL(rewritten.location, openWebUIUrl);
      if (location.origin === openWebUIUrl.origin) {
        rewritten.location = `${location.pathname}${location.search}${location.hash}`;
      }
    } catch {
    }
  }
  return rewritten;
}

function writeJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function startProxy(state) {
  const target = targetOptions();
  const transport = target.isHttps ? https : http;

  const requestHandler = (req, res) => {
    if (!authorized(req, state)) {
      writeJson(res, 403, { error: "router machine token required" });
      return;
    }

    const headers = prepareHeaders(req, state);
    if (!headers) {
      writeJson(res, 400, { error: "trusted user identity headers required" });
      return;
    }

    let upstreamResponse;
    let proxyReq;
    res.once("close", () => {
      if (res.writableEnded) return;
      upstreamResponse?.destroy();
      proxyReq?.destroy();
    });

    proxyReq = transport.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: req.url,
        method: req.method,
        headers,
      },
      (proxyRes) => {
        upstreamResponse = proxyRes;
        res.writeHead(proxyRes.statusCode ?? 502, rewriteResponseHeaders(proxyRes.headers));
        proxyRes.pipe(res);
        proxyRes.once("close", () => {
          if (!proxyRes.complete && !res.destroyed) res.destroy();
        });
      },
    );

    proxyReq.on("error", (error) => {
      log("upstream http proxy error", { error: String(error) });
      if (!res.headersSent) writeJson(res, 502, { error: "Open WebUI upstream unavailable" });
      else res.destroy();
    });

    req.pipe(proxyReq, { end: true });
  };

  const server = createAgentServer(requestHandler);

  server.on("upgrade", (req, socket, head) => {
    if (!authorized(req, state)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }

    const headers = prepareHeaders(req, state);
    if (!headers) {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }

    headers.connection = "upgrade";
    headers.upgrade = req.headers.upgrade ?? "websocket";
    const connect = target.isHttps
      ? (callback) => tls.connect({
          host: target.hostname,
          port: target.port,
          ...(net.isIP(target.hostname) ? {} : { servername: target.hostname }),
        }, callback)
      : (callback) => net.connect(target.port, target.hostname, callback);

    const upstream = connect(() => {
      const headerLines = Object.entries(headers)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : value}`)
        .join("\r\n");
      upstream.write(`${req.method ?? "GET"} ${req.url ?? "/"} HTTP/${req.httpVersion}\r\n${headerLines}\r\n\r\n`);
      if (head.length) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });

    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    socket.on("close", () => upstream.destroy());
    upstream.on("close", () => socket.destroy());
  });

  server.listen(Number.parseInt(LISTEN_PORT, 10), LISTEN_HOST, () => {
    log("host agent proxy listening", {
      listen: `${LISTEN_HOST}:${LISTEN_PORT}`,
      openWebUI: openWebUIUrl.toString(),
      publicUrl,
      tls: Boolean(agentTlsOptions),
    });
  });
}

let missingRegistrationLogged = false;

async function heartbeatLoop(state) {
  try {
    const response = await sendHeartbeat(state);
    if (response.status === 404) {
      if (!missingRegistrationLogged) {
        log("machine registration missing on router; restart the agent to register again");
        missingRegistrationLogged = true;
      }
    } else if (!response.ok) {
      log("heartbeat rejected", { status: response.status });
    } else {
      missingRegistrationLogged = false;
    }
  } catch (error) {
    log("heartbeat failed", { error: String(error) });
  }
}

const state = await restoreOrRegister();
startProxy(state);
void heartbeatLoop(state);
setInterval(() => void heartbeatLoop(state), 10_000).unref();
