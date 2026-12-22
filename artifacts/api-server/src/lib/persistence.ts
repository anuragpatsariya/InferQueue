import fs from "fs";
import path from "path";
import { isIP } from "net";
import { machines, settings, type MachineRecord, type RouterSettings } from "./store.js";
import { logger } from "./logger.js";

interface PersistedMachine extends Omit<MachineRecord, "lastSeen" | "registeredAt"> {
  lastSeen: string;
  registeredAt: string;
}

interface PersistedState {
  settings?: Partial<RouterSettings>;
  machines?: PersistedMachine[];
}

const skippedPersistedMachines = new Map<string, PersistedMachine>();

function serializeMachine(machine: MachineRecord): PersistedMachine {
  return {
    ...machine,
    activeUsers: 0,
    online: false,
    lastSeen: machine.lastSeen.toISOString(),
    registeredAt: machine.registeredAt.toISOString(),
  };
}

function stateFile(): string {
  return process.env["ROUTER_STATE_FILE"] ?? path.resolve(process.cwd(), ".llm-router-state.json");
}

function validNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function isLoopbackHostname(hostname: string): boolean {
  const ip = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "::1") return true;
  if (isIP(ip) !== 4) return false;
  return ip.startsWith("127.");
}

function isPlaintextNonLoopbackUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" && !isLoopbackHostname(url.hostname);
  } catch {
    return false;
  }
}

export function loadPersistedState(): void {
  const file = stateFile();
  skippedPersistedMachines.clear();
  if (!fs.existsSync(file)) return;

  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as PersistedState;

    if (validNumber(parsed.settings?.maxAsksPerSession, 1, 100)) {
      settings.maxAsksPerSession = Math.floor(parsed.settings.maxAsksPerSession);
    }
    if (validNumber(parsed.settings?.sessionIdleTimeoutMinutes, 1, 24 * 60)) {
      settings.sessionIdleTimeoutMinutes = Math.floor(parsed.settings.sessionIdleTimeoutMinutes);
    }

    for (const machine of parsed.machines ?? []) {
      if (!machine.id || !machine.name || !machine.openWebUIUrl || !machine.token) continue;
      if (process.env["NODE_ENV"] === "production" && isPlaintextNonLoopbackUrl(machine.openWebUIUrl)) {
        logger.warn(
          { machineId: machine.id },
          "Skipping persisted plaintext HTTP machine in production",
        );
        skippedPersistedMachines.set(machine.id, machine);
        continue;
      }
      machines.set(machine.id, {
        ...machine,
        activeUsers: 0,
        online: false,
        lastSeen: new Date(machine.lastSeen),
        registeredAt: new Date(machine.registeredAt),
      });
    }

    logger.info({ file, machines: machines.size }, "Loaded persisted router state");
  } catch (err) {
    logger.error({ err, file }, "Failed to load persisted router state");
  }
}

export function removeSkippedPersistedMachine(machineId: string, token: unknown): boolean {
  const machine = skippedPersistedMachines.get(machineId);
  if (!machine || machine.token !== token) return false;
  skippedPersistedMachines.delete(machineId);
  return true;
}

export function savePersistedState(
  nextMachines: MachineRecord[] = [...machines.values()],
  nextSettings: RouterSettings = settings,
): boolean {
  const file = stateFile();
  const activeIds = new Set(nextMachines.map((machine) => machine.id));
  const persisted: PersistedState = {
    settings: nextSettings,
    machines: [
      ...nextMachines.map(serializeMachine),
      ...[...skippedPersistedMachines.values()].filter((machine) => !activeIds.has(machine.id)),
    ],
  };

  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(persisted, null, 2), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    logger.error({ err, file }, "Failed to persist router state");
    return false;
  }
}
