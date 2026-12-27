import { fileURLToPath } from "node:url";
import { mkdirSync, existsSync } from "node:fs";
import os from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
const mode = process.argv[2];
if (!["local", "tunnel"].includes(mode))
  throw Error("Use node setup/host.mjs local or node setup/host.mjs tunnel");
const dir = new URL("./private/", import.meta.url);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const env = process.env;
env.ROUTER_URL ??= "http://127.0.0.1:" + (mode === "local" ? 8080 : 18080);
env.LISTEN_HOST = "127.0.0.1";
env.LISTEN_PORT ??= mode === "local" ? "3100" : "3102";
env.PUBLIC_URL ??= "http://127.0.0.1:" + env.LISTEN_PORT;
env.OPEN_WEBUI_URL = "http://127.0.0.1:3001";
env.MACHINE_NAME ??= os.hostname();
env.MAX_SLOTS ??= "1";
env.STATE_FILE ??= fileURLToPath(new URL(mode + ".json", dir));
if (!existsSync(new URL("verified", dir)))
  throw Error(
    "Run node setup/configure.mjs successfully before registering this host.",
  );
for (const url of [
  env.OPEN_WEBUI_URL + "/health",
  env.ROUTER_URL + "/api/admin/status",
]) {
  for (let n = 0; ; n++) {
    try {
      const r = await fetch(url, {
        signal: AbortSignal.timeout(3000),
        redirect: "error",
      });
      if (r.ok && (await r.json()).status !== false) break;
    } catch {}
    if (n === 39)
      throw Error(
        "Unavailable: " + url + ". Check Docker, router and SSH tunnel.",
      );
    if (!n) console.log("Waiting for", url);
    await sleep(1500);
  }
}
const { configure } = await import("./configure.mjs");
await configure(true);
await import("../artifacts/host-agent/host-agent.mjs");
