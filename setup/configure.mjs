import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
const url = "http://127.0.0.1:3001";
const dir = new URL("./private/", import.meta.url);
export async function configure(checking = false) {
  const container = JSON.parse(
    execFileSync("docker", ["inspect", "inferqueue-webui"], {
      encoding: "utf8",
    }),
  )[0];
  const binding = container.NetworkSettings.Ports["8080/tcp"];
  if (
    container.Config.Labels["com.docker.compose.project"] !==
      "inferqueue-host" ||
    binding?.length !== 1 ||
    binding[0].HostIp !== "127.0.0.1" ||
    binding[0].HostPort !== "3001"
  )
    throw Error(
      "Expected the dedicated setup/compose.yaml WebUI on loopback port 3001.",
    );
  if (
    !(
      await fetch(url + "/health", {
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      })
    ).ok
  )
    throw Error("Wait for WebUI health before continuing");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const owner = new URL("owner.txt", dir);

  const verified = new URL("verified", dir);
  const requested = checking
    ? JSON.parse(fs.readFileSync(verified, "utf8"))
    : process.argv.slice(2);
  if (checking && !fs.existsSync(owner))
    throw Error("Restore setup/private/owner.txt before starting.");
  const wanted = requested.length
    ? requested
    : ["llama3.1:8b", "deepseek-r1:8b"];
  if (!fs.existsSync(owner))
    fs.writeFileSync(owner, "owner-" + randomUUID() + "@inferqueue.local", {
      mode: 0o600,
      flag: "wx",
    });
  if (
    !/^owner-[a-f0-9-]{36}@inferqueue\.local$/.test(
      fs.readFileSync(owner, "utf8").trim(),
    )
  )
    throw Error("Invalid owner file");
  const headers = {
    "Content-Type": "application/json",
    "X-User-Email": fs.readFileSync(owner, "utf8").trim(),
    "X-User-Name": "InferQueue Host Administrator",
  };
  async function call(path, body) {
    const r = await fetch(url + path, {
      signal: AbortSignal.timeout(30000),
      headers,
      redirect: "error",
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    if (!r.ok) throw Error(path + " returned " + r.status);
    return r.json();
  }
  if (!checking) {
    const admin = await call("/api/v1/auths/signin", {
      email: "owner@example.com",
      password: "unused",
    });
    if (admin.role !== "admin")
      throw Error(
        "Expected a fresh dedicated WebUI with this owner as first user. Stop before registering.",
      );
    headers.Authorization = "Bearer " + admin.token;
    const models = (await call("/api/models")).data;
    for (const id of wanted) {
      const model = models.find((m) => m.id === id);
      if (!model)
        throw Error(
          "Missing in WebUI: " + id + ". Check Docker to Ollama connectivity.",
        );
      if (!model.info?.id)
        await call("/api/v1/models/create", {
          id,
          name: id,
          meta: {},
          params: {},
          access_grants: [
            { principal_type: "user", principal_id: "*", permission: "read" },
          ],
        });
    }
    delete headers.Authorization;
  }
  headers["X-User-Email"] = "check-" + headers["X-User-Email"];
  headers["X-User-Name"] = "InferQueue Host Check";
  const guest = await call("/api/v1/auths/signin", {
    email: "check@example.com",
    password: "unused",
  });
  if (guest.role !== "user") throw Error("Unexpected test guest role");
  headers.Authorization = "Bearer " + guest.token;
  const ids = (await call("/api/models")).data.map((m) => m.id);
  if (!wanted.every((id) => ids.includes(id)))
    throw Error("Guest cannot see every requested model");
  if (!checking) fs.writeFileSync(verified, JSON.stringify(wanted));
  console.log("Guest access verified", wanted);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await configure();
