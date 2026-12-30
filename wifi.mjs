import http from "node:http";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import { pipeline } from "node:stream";
const ip = process.argv[2];
const iface = Object.values(os.networkInterfaces())
  .flat()
  .find((a) => a.address === ip && !a.internal && a.family === "IPv4");
if (!iface?.cidr || !/^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(ip))
  throw Error("Usage: node wifi.mjs <private IPv4 address of this computer>");
const main = ip + ":5173",
  origin = "http://" + main;
const root = new URL("./artifacts/llm-router/dist/public/", import.meta.url);
const lan = new net.BlockList();
lan.addSubnet(ip, Number(iface.cidr.split("/")[1]));
function target(req, upgrade = false) {
  const host = req.headers.host;
  if (!lan.check(req.socket.remoteAddress) || !host || !req.url.startsWith("/"))
    return;
  const [id, ...suffix] = host.split(".");
  if (
    suffix.join(".") === ip + ".sslip.io:5173" &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
  )
    return id + ".localhost:8080";
  if (host !== main || (req.headers.origin && req.headers.origin !== origin))
    return;
  const key = req.method + " " + req.url.split("?")[0];
  if (
    upgrade
      ? key === "GET /api/ws"
      : /^(POST \/api\/queue\/join|DELETE \/api\/queue\/[a-z0-9-]+|POST \/api\/sessions\/[a-z0-9-]+\/release)$/.test(
          key,
        )
  )
    return "127.0.0.1:8080";
}
function forward(req, res, head) {
  const upgrade = head !== undefined;
  const host = target(req, upgrade);
  const fail = () => res.destroy();
  if (!host) {
    if (upgrade) return fail();
    if (
      req.headers.host === main &&
      lan.check(req.socket.remoteAddress) &&
      req.method === "GET" &&
      (req.url === "/" || /^\/assets\/[\w.-]+\.(js|css)$/.test(req.url))
    ) {
      const file = new URL(
        req.url === "/" ? "index.html" : req.url.slice(1),
        root,
      );
      if (fs.existsSync(file)) {
        res.setHeader(
          "Content-Type",
          file.pathname.endsWith(".js")
            ? "text/javascript"
            : file.pathname.endsWith(".css")
              ? "text/css"
              : "text/html",
        );
        pipeline(fs.createReadStream(file), res, () => {});
        return;
      }
    }
    return res.writeHead(403).end();
  }
  const headers = { ...req.headers, host };
  for (const k of Object.keys(headers))
    if (k.startsWith("x-forwarded-") || k === "forwarded") delete headers[k];
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port: 8080,
      path: req.url,
      method: req.method,
      headers,
    },
    (r) => {
      if (upgrade) {
        r.destroy();
        return fail();
      }
      const h = r.headers;
      if (h["content-security-policy"])
        h["content-security-policy"] = h["content-security-policy"].replaceAll(
          "http://localhost:5173",
          origin,
        );
      if (h.location)
        h.location = h.location.replace(
          "http://" + host + "/",
          "http://" + req.headers.host + "/",
        );
      res.writeHead(r.statusCode, h);
      r.on("error", fail).pipe(res);
    },
  );
  upstream.on("error", fail);
  res.on("close", () => upstream.destroy());
  if (upgrade) {
    upstream.on("upgrade", (r, s, rest) => {
      res.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
          Object.entries(r.headers)
            .map(([k, v]) => k + ": " + v)
            .join("\r\n") +
          "\r\n\r\n",
      );
      if (head.length) s.write(head);
      if (rest.length) res.write(rest);
      s.on("error", fail).on("close", fail);
      res.on("error", () => s.destroy()).on("close", () => s.destroy());
      s.pipe(res).pipe(s);
    });
    upstream.end();
  } else req.pipe(upstream);
}
http
  .createServer(forward)
  .on("upgrade", forward)
  .listen(5173, ip, () => console.log(origin));
