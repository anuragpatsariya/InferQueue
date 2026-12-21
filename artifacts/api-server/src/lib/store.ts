import { randomUUID } from "crypto";

export interface MachineRecord {
  id: string;
  name: string;
  openWebUIUrl: string;
  maxSlots: number;
  activeUsers: number;
  cpuPercent: number;
  memPercent: number;
  online: boolean;
  lastSeen: Date;
  registeredAt: Date;
  token: string;
}

export interface QueueEntryRecord {
  clientId: string;
  joinedAt: Date;
  disconnectedAt?: Date;
}

export interface SessionRecord {
  clientId: string;
  machineId: string;
  proxyId: string;
  assignedAt: Date;
  askCount: number;
  activeAsks: number;
  sessionUserId: string;
  lastActivityAt: Date;
  disconnectedAt?: Date;
  closing: boolean;
}

export interface RouterSettings {
  maxAsksPerSession: number;
  sessionIdleTimeoutMinutes: number;
}

export const machines = new Map<string, MachineRecord>();
export const queue: QueueEntryRecord[] = [];
export const sessions = new Map<string, SessionRecord>();

export const settings: RouterSettings = {
  maxAsksPerSession: 5,
  sessionIdleTimeoutMinutes: 15,
};

export function createMachineId(): string {
  return randomUUID();
}

export function createClientId(): string {
  return randomUUID();
}

export function getQueuePosition(clientId: string): number {
  const idx = queue.findIndex((e) => e.clientId === clientId);
  return idx === -1 ? -1 : idx + 1;
}

export function getOnlineMachines(): MachineRecord[] {
  return [...machines.values()].filter((m) => m.online);
}

export function getMachineFreeSlots(machine: MachineRecord): number {
  return Math.max(0, machine.maxSlots - machine.activeUsers);
}

export function getLeastLoadedMachine(requiredSlots = 1): MachineRecord | null {
  const online = getOnlineMachines();
  const available = online.filter((m) => getMachineFreeSlots(m) >= requiredSlots);
  if (available.length === 0) return null;

  return available.reduce((best, m) => {
    const ratioM = m.activeUsers / m.maxSlots;
    const ratioBest = best.activeUsers / best.maxSlots;
    if (ratioM < ratioBest) return m;
    if (ratioM > ratioBest) return best;
    if (m.activeUsers < best.activeUsers) return m;
    if (m.activeUsers > best.activeUsers) return best;
    return m.maxSlots > best.maxSlots ? m : best;
  });
}

export function machineSummary(m: MachineRecord) {
  return {
    id: m.id,
    name: m.name,
    openWebUIUrl: m.openWebUIUrl,
    maxSlots: m.maxSlots,
    activeUsers: m.activeUsers,
    cpuPercent: m.cpuPercent,
    memPercent: m.memPercent,
    online: m.online,
    lastSeen: m.lastSeen.toISOString(),
    registeredAt: m.registeredAt.toISOString(),
  };
}
