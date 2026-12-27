import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const staticRoot = path.resolve(
  scriptDir,
  "../artifacts/llm-router/dist/public",
);

function detectLanIp() {
  const candidates = [];
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const address of interfaces ?? []) {
      if (address.family !== "IPv4" || address.internal) continue;
      let score = 0;
      if (address.address.startsWith("192.168.")) score = 3;
      else if (address.address.startsWith("10.")) score = 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address.address)) score = 1;
      if (score > 0) candidates.push({ address: address.address, score });
    }
  }
  return candidates.sort((a, b) => b.score - a.score)[0]?.address ?? null;
}

function parsePort(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value <= 0 || value > 65535) {
    throw new Error(`${name} must be a valid TCP port`);
  }
  return value;
}

function normalizeRemoteAddress(address) {
  return (address ?? "").replace(/^::ffff:/, "");
}

function isPrivateAddress(address) {
  const ip = normalizeRemoteAddress(address);
  if (ip === "127.0.0.1" || ip === "::1") return true;
  const parts = ip.split(".").map(Number);
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }
  return (
    parts[0] === 10 ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168)
  );
}

const lanIp = process.env.LAN_IP ?? detectLanIp();
if (!lanIp) {
  throw new Error(
    "Could not detect a private LAN IPv4 address; set LAN_IP explicitly",
  );
}

const listenPort = parsePort("LAN_PROXY_PORT", 5173);
const apiPort = parsePort("API_PORT", 8080);
const apiHost = process.env.API_HOST ?? "127.0.0.1";
const publicHost = listenPort === 80 ? lanIp : `${lanIp}:${listenPort}`;
const publicOrigin = `http://${publicHost}`;
const sessionHostSuffix = `.${lanIp}.sslip.io`;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function hostWithoutExpectedPort(host) {
  const portSuffix = `:${listenPort}`;
  if (listenPort === 80) {
    if (host.endsWith(portSuffix)) return host.slice(0, -portSuffix.length);
    return host.includes(":") ? null : host;
  }
  return host.endsWith(portSuffix)
    ? host.slice(0, -portSuffix.length)
    : null;
}

function isSessionHostname(hostname) {
  if (!hostname.endsWith(sessionHostSuffix)) return false;
  const sessionId = hostname.slice(0, -sessionHostSuffix.length);
  return uuidPattern.test(sessionId);
}

if (!fs.existsSync(path.join(staticRoot, "index.html"))) {
  throw new Error(
    "Frontend build not found; run pnpm --filter @workspace/llm-router run build first",
  );
}

function targetHostFor(req, upgrade) {
  if (!isPrivateAddress(req.socket.remoteAddress)) return null;
  const host = req.headers.host?.toLowerCase();
  if (!host || !req.url?.startsWith("/")) return null;

  const hostname = hostWithoutExpectedPort(host);
  if (!hostname) return null;
  if (isSessionHostname(hostname)) return host;
  if (hostname !== lanIp) return null;
  if (req.headers.origin && req.headers.origin !== publicOrigin) return null;

  const pathOnly = req.url.split("?", 1)[0];
  if (upgrade) {
    return req.method === "GET" && pathOnly === "/api/ws" ? host : null;
  }
  return pathOnly.startsWith("/api/") ? host : null;
}

function contentTypeFor(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return (
    {
      ".css": "text/css; charset=utf-8",
      ".html": "text/html; charset=utf-8",
      ".jpg": "image/jpeg",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".png": "image/png",
      ".svg": "image/svg+xml",
      ".txt": "text/plain; charset=utf-8",
      ".webp": "image/webp",
    }[extension] ?? "application/octet-stream"
  );
}

function serveStatic(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, publicOrigin).pathname);
  } catch {
    return false;
  }
  if (pathname.includes("\0")) return false;

  let filePath = path.resolve(staticRoot, `.${pathname}`);
  if (
    filePath !== staticRoot &&
    !filePath.startsWith(`${staticRoot}${path.sep}`)
  )
    return false;
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    stat = null;
  }
  if (!stat || stat.isDirectory()) {
    if (path.extname(pathname) !== "") return false;
    filePath = path.join(staticRoot, "index.html");
  }

  res.writeHead(200, {
    "content-type": contentTypeFor(filePath),
    "cache-control": "no-cache",
  });
  if (req.method === "HEAD") {
    res.end();
    return true;
  }
  pipeline(fs.createReadStream(filePath), res, () => {});
  return true;
}

function forward(req, res, head) {
  const upgrade = head !== undefined;
  const targetHost = targetHostFor(req, upgrade);
  const fail = () => res.destroy();

  if (!targetHost) {
    if (upgrade) {
      fail();
      return;
    }
    if (!serveStatic(req, res)) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
    }
    return;
  }

  const headers = { ...req.headers, host: targetHost };
  for (const name of Object.keys(headers)) {
    if (name.startsWith("x-forwarded-") || name === "forwarded")
      delete headers[name];
  }

  const upstream = http.request(
    {
      host: apiHost,
      port: apiPort,
      path: req.url,
      method: req.method,
      headers,
    },
    (response) => {
      if (upgrade) {
        response.destroy();
        fail();
        return;
      }
      res.writeHead(response.statusCode ?? 502, response.headers);
      response.on("error", fail).pipe(res);
    },
  );

  upstream.on("error", fail);
  res.on("close", () => upstream.destroy());

  if (upgrade) {
    upstream.on("upgrade", (response, socket, rest) => {
      const responseHeaders = Object.entries(response.headers)
        .map(
          ([name, value]) =>
            `${name}: ${Array.isArray(value) ? value.join(", ") : value}`,
        )
        .join("\r\n");
      res.write(
        `HTTP/1.1 101 Switching Protocols\r\n${responseHeaders}\r\n\r\n`,
      );
      if (head.length > 0) socket.write(head);
      if (rest.length > 0) res.write(rest);
      socket.on("error", fail).on("close", fail);
      res
        .on("error", () => socket.destroy())
        .on("close", () => socket.destroy());
      socket.pipe(res).pipe(socket);
    });
    upstream.end();
    return;
  }

  req.pipe(upstream);
}

if (!fs.existsSync(staticRoot)) {
  throw new Error(
    "Frontend build directory not found; run pnpm --filter @workspace/llm-router run build first",
  );
}

const server = http.createServer(forward);
server.on("upgrade", forward);
server.on("error", (error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
server.listen(listenPort, lanIp, () => {
  console.log(`LAN development proxy listening at ${publicOrigin}`);
  console.log(
    `Session URLs should use http://{sessionId}.${lanIp}.sslip.io:${listenPort}`,
  );
});
