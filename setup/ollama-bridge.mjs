import net from "node:net";
import { execFileSync } from "node:child_process";

const targetHost = process.env.OLLAMA_TARGET_HOST ?? "127.0.0.1";
const targetPort = Number(process.env.OLLAMA_TARGET_PORT ?? "11434");
const listenPort = Number(process.env.OLLAMA_BRIDGE_PORT ?? "11434");
if (
  !Number.isInteger(targetPort) ||
  !Number.isInteger(listenPort) ||
  targetPort < 1 ||
  targetPort > 65535 ||
  listenPort < 1 ||
  listenPort > 65535
)
  throw Error("Invalid Ollama bridge port");

function dockerJson(args) {
  return JSON.parse(
    execFileSync("docker", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
}

const bridge = dockerJson(["network", "inspect", "bridge"])[0];
const gateway = bridge?.IPAM?.Config?.find(
  (network) => network.Gateway && !network.Gateway.includes(":"),
)?.Gateway;
if (!gateway) throw Error("Docker bridge gateway is unavailable");

function containerIps() {
  const container = dockerJson(["inspect", "inferqueue-webui"])[0];
  if (!container?.State?.Running) return new Set();
  return new Set(
    Object.values(container?.NetworkSettings?.Networks ?? {})
      .map((network) => network.IPAddress)
      .filter(Boolean),
  );
}

let allowedIps = new Set();
let refreshAt = 0;
function allowed(address) {
  const now = Date.now();
  if (now >= refreshAt) {
    try {
      allowedIps = containerIps();
    } catch {
      allowedIps = new Set();
    }
    refreshAt = now + 5000;
  }
  return allowedIps.has(address?.replace(/^::ffff:/, ""));
}

const server = net.createServer((client) => {
  if (!allowed(client.remoteAddress)) {
    client.destroy();
    return;
  }
  const upstream = net.connect(targetPort, targetHost);
  client.pipe(upstream).pipe(client);
  client.on("error", () => upstream.destroy());
  client.on("close", () => upstream.destroy());
  upstream.on("error", () => client.destroy());
});

server.listen(listenPort, gateway, () =>
  console.log(
    `Ollama bridge listening on ${gateway}:${listenPort} for inferqueue-webui only`,
  ),
);
