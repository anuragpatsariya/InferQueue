import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import http from "node:http";
import { randomUUID } from "node:crypto";

test("local router, loopback agent, queue, proxy, release", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "iq-test-"));
  const children = [];
  const web = http.createServer((req, res) =>
    res.end(req.headers["x-user-email"] || "missing identity"),
  );
  t.after(async () => {
    for (const p of children.reverse())
      if (p.exitCode === null && !p.signalCode) {
        const done = once(p, "exit");
        p.kill();
        await done;
      }
    web.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function port(server = http.createServer()) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const value = server.address().port;
    if (server !== web) await new Promise((r) => server.close(r));
    return value;
  }
  const ui = await port(web),
    api = await port(),
    agent = await port();
  const base = "http://127.0.0.1:" + api;
  const token = randomUUID();
  function run(file, env) {
    const child = spawn(process.execPath, [file], {
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        ...env,
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    children.push(child);
  }
  async function ready(url, status) {
    for (let i = 0; i < 80; i++) {
      if (children.some((p) => p.exitCode !== null))
        throw Error("Child exited");
      if (
        await fetch(url)
          .then((r) => r.status === status)
          .catch(() => false)
      )
        return;
      await delay(100);
    }
    throw Error("Timeout waiting for " + url);
  }
  run("setup/router.mjs", {
    PORT: String(api),
    ADMIN_PASSWORD: randomUUID(),
    MACHINE_REG_TOKEN: token,
    ROUTER_STATE_FILE: join(dir, "router.json"),
  });
  await ready(base + "/api/admin/status", 200);
  const pub = "http://127.0.0.1:" + agent;
  run("artifacts/host-agent/host-agent.mjs", {
    ROUTER_URL: base,
    REGISTRATION_TOKEN: token,
    PUBLIC_URL: pub,
    LISTEN_HOST: "127.0.0.1",
    LISTEN_PORT: String(agent),
    STATE_FILE: join(dir, "agent.json"),
    OPEN_WEBUI_URL: "http://127.0.0.1:" + ui,
  });
  await ready(pub, 403);
  const post = (path) =>
    fetch(base + "/api/" + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }).then((r) => r.json());
  const session = await post("queue/join");
  assert.equal(session.alreadyAssigned, true);
  const request = (host = new URL(session.proxyUrl).host) =>
    new Promise((resolve, reject) =>
      http
        .get(
          base + "/",
          { headers: { host } },
          (r) => {
            let data = "";
            r.on("data", (d) => (data += d)).on("end", () =>
              resolve([r.statusCode, data]),
            );
          },
        )
        .on("error", reject),
    );
  const [status, email] = await request();
  assert.equal(status, 200);
  assert.match(email, /^user-.+@llm-router\.local$/);
  const legacyHost = new URL(session.proxyUrl).host.replace(
    ".localhost",
    ".lvh.me",
  );
  const [legacyStatus, legacyEmail] = await request(legacyHost);
  assert.equal(legacyStatus, 200);
  assert.match(legacyEmail, /^user-.+@llm-router\.local$/);
  assert.equal(
    (await post("sessions/" + session.clientId + "/release")).requeued,
    false,
  );
  assert.notEqual((await request())[0], 200);
});
