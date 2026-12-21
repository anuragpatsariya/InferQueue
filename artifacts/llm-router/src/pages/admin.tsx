import { useEffect, useRef, useState } from "react";
import type { SVGProps } from "react";
import { Layout } from "@/components/Layout";
import {
  useGetStats,
  getGetStatsQueryKey,
  useListMachines,
  getListMachinesQueryKey,
  useGetQueue,
  getGetQueueQueryKey,
  useListSessions,
  getListSessionsQueryKey,
  useGetAdminSettings,
  getGetAdminSettingsQueryKey,
  useUpdateAdminSettings,
  useKickSession,
  useLeaveQueue,
  useAdminRemoveMachine,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Activity, HardDrive, LogOut, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AdminLogin } from "@/components/AdminLogin";
import { getAdminToken, logoutAdmin, verifyAdmin } from "@/lib/adminAuth";
import { useToast } from "@/hooks/use-toast";

function ServerIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect width="20" height="8" x="2" y="2" rx="2" ry="2" />
      <rect width="20" height="8" x="2" y="14" rx="2" ry="2" />
      <line x1="6" x2="6.01" y1="6" y2="6" />
      <line x1="6" x2="6.01" y1="18" y2="18" />
    </svg>
  );
}

export default function Admin() {
  const [authState, setAuthState] = useState<"checking" | "in" | "out">(
    () => (getAdminToken() ? "checking" : "out"),
  );

  useEffect(() => {
    if (authState !== "checking") return;
    let cancelled = false;
    void verifyAdmin().then((ok) => {
      if (cancelled) return;
      setAuthState(ok ? "in" : "out");
    });
    return () => {
      cancelled = true;
    };
  }, [authState]);

  if (authState === "checking") {
    return (
      <Layout title="CONTROL TOWER">
        <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">
          Verifying access…
        </div>
      </Layout>
    );
  }

  if (authState === "out") {
    return <AdminLogin onSuccess={() => setAuthState("in")} />;
  }

  return <AdminDashboard onLogout={() => {
    logoutAdmin();
    setAuthState("out");
  }} />;
}

function AdminDashboard({ onLogout }: { onLogout: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: stats } = useGetStats({ query: { queryKey: getGetStatsQueryKey(), refetchInterval: 10000 } });
  const { data: machineList } = useListMachines({ query: { queryKey: getListMachinesQueryKey(), refetchInterval: 15000 } });
  const { data: queueData } = useGetQueue({ query: { queryKey: getGetQueueQueryKey(), refetchInterval: 10000 } });
  const { data: sessions } = useListSessions({ query: { queryKey: getListSessionsQueryKey(), refetchInterval: 10000 } });
  const { data: adminSettings } = useGetAdminSettings({ query: { queryKey: getGetAdminSettingsQueryKey() } });

  const updateSettings = useUpdateAdminSettings();
  const kickSession = useKickSession();
  const leaveQueue = useLeaveQueue();
  const removeMachine = useAdminRemoveMachine();

  const [maxAsks, setMaxAsks] = useState("5");
  const [idleMinutes, setIdleMinutes] = useState("15");

  useEffect(() => {
    if (!adminSettings) return;
    setMaxAsks(String(adminSettings.maxAsksPerSession));
    setIdleMinutes(String(adminSettings.sessionIdleTimeoutMinutes));
  }, [adminSettings]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: getGetStatsQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getListMachinesQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getGetQueueQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getListSessionsQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getGetAdminSettingsQueryKey() });
  };

  const actionError = (fallback: string) => () => {
    toast({ title: fallback, variant: "destructive" });
  };

  const saveSettings = () => {
    updateSettings.mutate(
      {
        data: {
          maxAsksPerSession: Number(maxAsks),
          sessionIdleTimeoutMinutes: Number(idleMinutes),
        },
      },
      {
        onSuccess: () => {
          toast({ title: "Runtime settings saved" });
          invalidateAll();
        },
        onError: actionError("Failed to save settings"),
      },
    );
  };

  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const adminClientId = `__admin__${Math.random().toString(36).slice(2)}`;
    const wsUrl = new URL(`/api/ws?clientId=${adminClientId}`, window.location.origin);
    wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";

    const ws = new WebSocket(wsUrl.toString());
    wsRef.current = ws;

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data as string) as { type: string };
        if (
          data.type === "machine_status_changed" ||
          data.type === "queue_updated" ||
          data.type === "settings_updated"
        ) {
          invalidateAll();
        }
      } catch {
      }
    };

    return () => {
      ws.close();
    };
  }, [queryClient]);

  return (
    <Layout title="CONTROL TOWER">
      <div className="p-6 space-y-6 max-w-[1600px] mx-auto w-full">
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={onLogout}
            data-testid="admin-logout"
          >
            <LogOut className="h-3.5 w-3.5 mr-1" />
            Sign out
          </Button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Queue Depth</CardTitle>
              <Users className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold font-mono">{stats?.queueDepth ?? 0}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Active Sessions</CardTitle>
              <Activity className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold font-mono">{stats?.activeSessions ?? 0}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Slots Used</CardTitle>
              <HardDrive className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold font-mono">
                {stats?.usedSlots ?? 0}{" "}
                <span className="text-muted-foreground text-xl">/ {stats?.totalSlots ?? 0}</span>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Machines Online</CardTitle>
              <ServerIcon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold font-mono text-primary">{stats?.machinesOnline ?? 0}</div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Runtime Settings</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div className="space-y-2">
              <Label>Asks per session</Label>
              <Input
                type="number"
                min={1}
                max={100}
                value={maxAsks}
                onChange={(e) => setMaxAsks(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Users get one slot and this many completion requests before requeueing.
              </p>
            </div>
            <div className="space-y-2">
              <Label>Idle timeout (minutes)</Label>
              <Input
                type="number"
                min={1}
                max={1440}
                value={idleMinutes}
                onChange={(e) => setIdleMinutes(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Active sessions expire after this long without an ask.
              </p>
            </div>
            <Button onClick={saveSettings} disabled={updateSettings.isPending}>
              Save settings
            </Button>
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="col-span-1 lg:col-span-2">
            <CardHeader>
              <CardTitle>Host Pool</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Status</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>URL</TableHead>
                    <TableHead className="text-right">Load</TableHead>
                    <TableHead className="text-right">Slots</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {machineList?.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell>
                        {m.online ? (
                          <Badge variant="outline" className="text-green-600 border-green-600/30 bg-green-500/10">Online</Badge>
                        ) : (
                          <Badge variant="outline" className="text-destructive border-destructive/30 bg-destructive/10">Offline</Badge>
                        )}
                      </TableCell>
                      <TableCell className="font-medium">{m.name}</TableCell>
                      <TableCell className="text-muted-foreground font-mono text-xs">{m.openWebUIUrl}</TableCell>
                      <TableCell className="text-right">
                        <div className="text-xs">CPU: {m.cpuPercent}%</div>
                        <div className="text-xs">MEM: {m.memPercent}%</div>
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        {m.activeUsers} / {m.maxSlots}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={removeMachine.isPending}
                          onClick={() => {
                            if (!window.confirm(`Remove ${m.name} from the pool?`)) return;
                            removeMachine.mutate({ machineId: m.id }, {
                              onSuccess: () => {
                                toast({ title: "Machine removed" });
                                invalidateAll();
                              },
                              onError: actionError("Failed to remove machine"),
                            });
                          }}
                        >
                          Remove
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {(!machineList || machineList.length === 0) && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                        No host machines registered
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Waiting Queue</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Pos</TableHead>
                    <TableHead>Client</TableHead>
                    <TableHead>Joined</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {queueData?.map((q) => (
                    <TableRow key={q.clientId}>
                      <TableCell className="font-mono font-bold text-primary">{q.position}</TableCell>
                      <TableCell className="font-mono text-xs truncate max-w-[100px]">
                        {q.clientId.substring(0, 8)}...
                      </TableCell>
                      <TableCell className="text-muted-foreground text-xs">
                        {new Date(q.joinedAt).toLocaleTimeString()}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={leaveQueue.isPending}
                          onClick={() =>
                            leaveQueue.mutate({ clientId: q.clientId }, {
                              onSuccess: () => {
                                toast({ title: "User removed from queue" });
                                invalidateAll();
                              },
                              onError: actionError("Failed to remove queued user"),
                            })
                          }
                        >
                          Remove
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {(!queueData || queueData.length === 0) && (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center text-muted-foreground py-6">
                        Queue is empty
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Active Sessions</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Client</TableHead>
                    <TableHead>Machine</TableHead>
                    <TableHead>Asks</TableHead>
                    <TableHead>Since</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sessions?.map((s) => (
                    <TableRow key={s.clientId}>
                      <TableCell className="font-mono text-xs truncate max-w-[100px]">
                        {s.clientId.substring(0, 8)}...
                      </TableCell>
                      <TableCell className="font-medium text-sm">{s.machineName}</TableCell>
                      <TableCell className="font-mono text-sm">{s.askCount}/{s.maxAsks}</TableCell>
                      <TableCell className="text-muted-foreground text-xs">
                        {new Date(s.assignedAt).toLocaleTimeString()}
                      </TableCell>
                      <TableCell className="text-right space-x-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={kickSession.isPending}
                          onClick={() =>
                            kickSession.mutate({ clientId: s.clientId, data: { requeue: true } }, {
                              onSuccess: () => {
                                toast({ title: "Session ended and user requeued" });
                                invalidateAll();
                              },
                              onError: actionError("Failed to requeue session"),
                            })
                          }
                        >
                          Requeue
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={kickSession.isPending}
                          onClick={() =>
                            kickSession.mutate({ clientId: s.clientId, data: { requeue: false } }, {
                              onSuccess: () => {
                                toast({ title: "Session kicked" });
                                invalidateAll();
                              },
                              onError: actionError("Failed to kick session"),
                            })
                          }
                        >
                          Kick
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {(!sessions || sessions.length === 0) && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-muted-foreground py-6">
                        No active sessions
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      </div>
    </Layout>
  );
}
