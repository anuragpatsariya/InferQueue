import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
const dir = new URL("./private/", import.meta.url);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const password = new URL("admin-password.txt", dir);
if (!process.env.ADMIN_PASSWORD) {
  if (!existsSync(password))
    writeFileSync(password, randomBytes(24).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
  process.env.ADMIN_PASSWORD = readFileSync(password, "utf8").trim();
  console.log("Admin password file", fileURLToPath(password));
}
if (!process.env.ADMIN_PASSWORD.trim()) throw Error("Empty admin password");
process.chdir(
  fileURLToPath(new URL("../artifacts/api-server/", import.meta.url)),
);
process.env.NODE_ENV = "development";
process.env.PORT ??= "8080";
process.env.ROUTER_PUBLIC_ORIGIN ??= "http://localhost:5173";
process.env.SESSION_PROXY_URL_TEMPLATE ??=
  "http://{sessionId}.localhost:" + process.env.PORT;
await import("../artifacts/api-server/dist/index.mjs");
