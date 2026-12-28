import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

test("isolated host bootstrap and restart checks", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "iq-config-"));
  const file = join(dir, "configure.mjs");
  copyFileSync(new URL("./configure.mjs", import.meta.url), file);
  const project = "inferqueue-host";
  let current = "personal";
  t.mock.method(child, "execFileSync", () =>
    JSON.stringify([
      {
        Config: { Labels: { "com.docker.compose.project": current } },
        NetworkSettings: {
          Ports: { "8080/tcp": [{ HostIp: "127.0.0.1", HostPort: "3001" }] },
        },
      },
    ]),
  );
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(dir, { recursive: true, force: true });
  });
  const { configure } = await import(pathToFileURL(file));
  const created = new Set();
  let guestRole = "user";
  t.mock.method(globalThis, "fetch", async (url, { headers, body }) => {
    if (url.endsWith("/health")) return Response.json({ status: true });
    const guest = headers["X-User-Email"].startsWith("check-");
    if (url.endsWith("/signin"))
      return Response.json({
        role: guest ? guestRole : "admin",
        token: "test",
      });
    if (url.endsWith("/create")) {
      assert.equal(guest, false);
      const model = JSON.parse(body);
      assert.deepEqual(model.access_grants, [
        { principal_type: "user", principal_id: "*", permission: "read" },
      ]);
      assert.ok(!created.has(model.id));
      created.add(model.id);
      return Response.json(model);
    }
    assert.ok(url.endsWith("/api/models"));
    return Response.json({
      data: ["llama3.1:8b", "deepseek-r1:8b"]
        .filter((id) => !guest || created.has(id))
        .map((id) => ({ id, info: created.has(id) ? { id } : null })),
    });
  });
  await assert.rejects(configure(), /dedicated/);
  assert.equal(existsSync(join(dir, "private")), false);
  current = project;
  await configure();
  await configure();
  assert.equal(created.size, 2);
  await configure(true);
  guestRole = "pending";
  await assert.rejects(configure(true), /guest role/);
});
