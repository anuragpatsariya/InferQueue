import { spawnSync } from "node:child_process";

const env = { ...process.env, NODE_ENV: "development" };
const isWindows = process.platform === "win32";
const runPnpm = (args) =>
  spawnSync(isWindows ? "pnpm.cmd" : "pnpm", args, {
    env,
    shell: isWindows,
    stdio: "inherit",
  });

const build = runPnpm(["run", "build"]);
if (build.status !== 0) process.exit(build.status ?? 1);

const start = runPnpm(["run", "start"]);
process.exit(start.status ?? 1);
