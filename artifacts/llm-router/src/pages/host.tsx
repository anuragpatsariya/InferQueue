import { useState, useEffect, useRef } from "react";
import { Layout } from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  useRegisterMachine,
  useDeregisterMachine,
  useMachineHeartbeat,
  type Machine,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { Copy, Terminal, PowerOff, Wifi, WifiOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export default function Host() {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("http://");
  const [slots, setSlots] = useState(2);
  const [registrationToken, setRegistrationToken] = useState("");
  const [registeredMachine, setRegisteredMachine] = useState<{
    id: string;
    token: string;
  } | null>(null);

  const registerMutation = useRegisterMachine({
    request: {
      headers: registrationToken
        ? { "X-Registration-Token": registrationToken }
        : {},
    },
  });
  const deregisterMutation = useDeregisterMachine();
  const heartbeatMutation = useMachineHeartbeat();
  const { toast } = useToast();

  const [liveMachine, setLiveMachine] = useState<Machine | null>(null);

  useEffect(() => {
    if (!registeredMachine) {
      setLiveMachine(null);
      return;
    }

    let cancelled = false;
    const fetchStatus = async () => {
      try {
        const res = await fetch(
          `/api/machines/${encodeURIComponent(registeredMachine.id)}/status`,
          {
            headers: { "X-Machine-Token": registeredMachine.token },
          },
        );
        if (!res.ok) return;
        const data = (await res.json()) as Machine;
        if (!cancelled) setLiveMachine(data);
      } catch {
        // ignore transient errors
      }
    };

    void fetchStatus();
    const id = setInterval(fetchStatus, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [registeredMachine]);

  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!registeredMachine) {
      if (heartbeatRef.current) clearInterval(heartbeatRef.current);
      return;
    }

    const send = () => {
      heartbeatMutation.mutate({
        machineId: registeredMachine.id,
        data: {
          token: registeredMachine.token,
          cpuPercent: undefined,
          memPercent: undefined,
        },
      });
    };

    send();
    heartbeatRef.current = setInterval(send, 10_000);
    return () => {
      if (heartbeatRef.current) clearInterval(heartbeatRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registeredMachine?.id, registeredMachine?.token]);

  const handleRegister = (e: React.FormEvent) => {
    e.preventDefault();
    registerMutation.mutate(
      { data: { name, openWebUIUrl: url, maxSlots: slots } },
      {
        onSuccess: (data) => {
          setRegisteredMachine({ id: data.machine.id, token: data.token });
          toast({ title: "Machine registered successfully" });
        },
        onError: () => {
          toast({ title: "Registration failed. Check the URL and try again.", variant: "destructive" });
        },
      },
    );
  };

  const handleDeregister = () => {
    if (!registeredMachine) return;
    deregisterMutation.mutate(
      {
        machineId: registeredMachine.id,
        data: { token: registeredMachine.token },
      },
      {
        onSuccess: () => {
          setRegisteredMachine(null);
          toast({ title: "Machine deregistered" });
        },
      },
    );
  };

  return (
    <Layout title="HOST POOL">
      <div className="flex-1 p-6 max-w-2xl mx-auto w-full space-y-4">
        {!registeredMachine ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Terminal className="h-5 w-5" /> Register Host Machine
              </CardTitle>
              <CardDescription>
                Add your local Open WebUI instance to the router pool. For production, use the host agent so the router receives real CPU/memory metrics and authenticated trusted-header access; browser registration is a manual fallback and must remain open.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="mb-4 rounded-md border bg-muted/40 p-3 text-xs space-y-2">
                <div className="font-medium">Recommended production setup</div>
                <p className="text-muted-foreground">
                  Run the dependency-free host agent on the machine and point your tunnel at the agent port. The agent reports real CPU/memory and keeps the machine registered without this browser tab.
                </p>
                <code className="block overflow-x-auto rounded bg-background p-2">
                  ROUTER_URL=&lt;router-url&gt; PUBLIC_URL=&lt;tunnel-url&gt; node host-agent.mjs
                </code>
                <p className="text-muted-foreground">
                  The manual form below is a development/trusted-network fallback.
                </p>
              </div>
              <form onSubmit={handleRegister} className="space-y-4">
                <div className="space-y-2">
                  <Label>Machine Name</Label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. RTX-4090-Node"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label>Open WebUI URL</Label>
                  <Input
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://agent.example.com or http://127.0.0.1:3100"
                    required
                  />
                  <p className="text-xs text-muted-foreground">
                    HTTPS is required except for literal loopback IPs or when the operator explicitly allows trusted-network HTTP.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>Max Concurrent Slots</Label>
                  <Input
                    type="number"
                    min={1}
                    max={10}
                    value={slots}
                    onChange={(e) => setSlots(Number(e.target.value))}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label>Registration Token</Label>
                  <Input
                    type="password"
                    value={registrationToken}
                    onChange={(e) => setRegistrationToken(e.target.value)}
                    placeholder="Required if the operator enabled MACHINE_REG_TOKEN"
                  />
                </div>
                <Button
                  type="submit"
                  className="w-full"
                  disabled={registerMutation.isPending}
                >
                  Register & Connect
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : (
          <>
            <Card className="border-primary/20 bg-primary/5">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-primary flex items-center gap-2">
                    {liveMachine?.online !== false ? (
                      <>
                        <div className="h-3 w-3 rounded-full bg-green-500 animate-pulse" />
                        Machine Active & Routing
                      </>
                    ) : (
                      <>
                        <div className="h-3 w-3 rounded-full bg-destructive" />
                        Machine Offline
                      </>
                    )}
                  </CardTitle>
                  {liveMachine && (
                    <Badge
                      variant="outline"
                      className={
                        liveMachine.online
                          ? "text-green-600 border-green-600/30 bg-green-500/10"
                          : "text-destructive border-destructive/30 bg-destructive/10"
                      }
                    >
                      {liveMachine.online ? (
                        <Wifi className="h-3 w-3 mr-1" />
                      ) : (
                        <WifiOff className="h-3 w-3 mr-1" />
                      )}
                      {liveMachine.online ? "Online" : "Offline"}
                    </Badge>
                  )}
                </div>
                <CardDescription>
                  Keep this page open to maintain the heartbeat.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {liveMachine && (
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="bg-background border rounded-md p-3">
                      <div className="text-2xl font-bold font-mono">
                        {liveMachine.activeUsers}
                        <span className="text-muted-foreground text-base">
                          /{liveMachine.maxSlots}
                        </span>
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">Slots Used</div>
                    </div>
                    <div className="bg-background border rounded-md p-3">
                      <div className="text-2xl font-bold font-mono">
                        {liveMachine.cpuPercent.toFixed(0)}
                        <span className="text-muted-foreground text-base">%</span>
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">CPU</div>
                    </div>
                    <div className="bg-background border rounded-md p-3">
                      <div className="text-2xl font-bold font-mono">
                        {liveMachine.memPercent.toFixed(0)}
                        <span className="text-muted-foreground text-base">%</span>
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">Memory</div>
                    </div>
                  </div>
                )}

                <div className="bg-background border rounded-md p-4 space-y-2">
                  <Label className="text-xs text-muted-foreground uppercase">
                    Authentication Token
                  </Label>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 bg-muted p-2 rounded text-xs overflow-x-auto">
                      {registeredMachine.token}
                    </code>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() =>
                        void navigator.clipboard.writeText(registeredMachine.token)
                      }
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                  <p className="text-xs text-destructive mt-1">
                    Copy this token now. It will not be shown again.
                  </p>
                </div>

                <Button
                  variant="destructive"
                  className="w-full"
                  onClick={handleDeregister}
                  disabled={deregisterMutation.isPending}
                >
                  <PowerOff className="h-4 w-4 mr-2" />
                  Disconnect Machine
                </Button>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </Layout>
  );
}
