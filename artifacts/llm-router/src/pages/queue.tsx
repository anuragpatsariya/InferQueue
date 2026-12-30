import { useEffect, useState, useRef } from "react";
import { Layout } from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { useJoinQueue, useLeaveQueue, useReleaseSession } from "@workspace/api-client-react";
import { Loader2, Zap, MessageSquare, RefreshCw } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

// Only rewrite local development sessions when using the Wi-Fi gateway.
function sessionUrl(raw: string) {
  const url = new URL(raw, window.location.origin);
  const ip = window.location.hostname;
  if (window.location.port === "5173" && /^\d+\.\d+\.\d+\.\d+$/.test(ip)
      && url.port === "8080" && /^[a-f0-9-]{36}\.(?:lvh\.me|localhost)$/.test(url.hostname)) {
    url.hostname = url.hostname.split(".")[0] + "." + ip + ".sslip.io";
    url.port = "5173";
  }
  return url.href;
}

interface WsEvent {
  type: string;
  position?: number;
  total?: number;
  proxyUrl?: string;
  machineName?: string;
  askCount?: number;
  maxAsks?: number;
  reason?: string;
}

function expiryMessage(reason?: string): string {
  switch (reason) {
    case "ask_limit_reached":
      return "Ask limit reached. Join the queue again for another session.";
    case "idle_timeout":
      return "Your session expired because it was idle. Join the queue again when ready.";
    case "machine_offline":
      return "Host machine went offline. You were placed back in the queue.";
    case "admin_kicked":
      return "Your session was ended by an operator.";
    default:
      return "Your session was terminated.";
  }
}

export default function Queue() {
  const [clientId, setClientId] = useState<string | null>(
    localStorage.getItem("llm_client_id"),
  );
  const [position, setPosition] = useState<number | null>(null);
  const [proxyUrl, setProxyUrl] = useState<string | null>(null);
  const [askCount, setAskCount] = useState(0);
  const [maxAsks, setMaxAsks] = useState<number | null>(null);
  const [machineName, setMachineName] = useState<string | null>(null);
  const [endedReason, setEndedReason] = useState<string | null>(null);

  const joinMutation = useJoinQueue();
  const leaveMutation = useLeaveQueue();
  const releaseMutation = useReleaseSession();
  const { toast } = useToast();
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!clientId) return;

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const wsUrl = new URL(
        `/api/ws?clientId=${encodeURIComponent(clientId)}`,
        window.location.origin,
      );
      wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";

      const ws = new WebSocket(wsUrl.toString());
      wsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string) as WsEvent;
          if (data.type === "state_reset") {
            setPosition(null);
            setProxyUrl(null);
            setAskCount(0);
            setMaxAsks(null);
            setMachineName(null);
            setEndedReason(null);
          } else if (data.type === "queue_position" && data.position !== undefined) {
            setPosition(data.position);
            setProxyUrl(null);
            setEndedReason(null);
          } else if (data.type === "session_assigned" && data.proxyUrl) {
            setProxyUrl(data.proxyUrl);
            setAskCount(data.askCount ?? 0);
            setMaxAsks(data.maxAsks ?? null);
            setMachineName(data.machineName ?? null);
            setPosition(null);
            setEndedReason(null);
          } else if (data.type === "queue_removed") {
            setPosition(null);
          } else if (data.type === "ask_update") {
            setAskCount(data.askCount ?? 0);
            setMaxAsks(data.maxAsks ?? null);
          } else if (data.type === "settings_updated") {
            setMaxAsks(data.maxAsks ?? null);
          } else if (data.type === "session_expired") {
            if (data.maxAsks !== undefined) setMaxAsks(data.maxAsks);
            if (data.reason === "ask_limit_reached") {
              setEndedReason(data.reason);
            } else {
              setProxyUrl(null);
              setAskCount(0);
              setMaxAsks(null);
              setMachineName(null);
              setEndedReason(null);
            }
            if (data.reason !== "all_released") {
              toast({
                title: "Session ended",
                description: expiryMessage(data.reason),
                variant: "destructive",
              });
            }
          }
        } catch {
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        reconnectTimer = setTimeout(connect, 2000);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [clientId, toast]);

  const handleJoin = () => {
    joinMutation.mutate(
      { data: { clientId: clientId ?? undefined } },
      {
        onSuccess: (data) => {
          const id = data.clientId;
          setClientId(id);
          localStorage.setItem("llm_client_id", id);
          if (data.alreadyAssigned && data.proxyUrl) {
            setProxyUrl(data.proxyUrl);
            setAskCount(data.askCount ?? 0);
            setMaxAsks(data.maxAsks ?? null);
            setPosition(null);
          } else {
            setPosition(data.position);
          }
        },
        onError: () => {
          toast({ title: "Failed to join queue", variant: "destructive" });
        },
      },
    );
  };

  const handleLeave = () => {
    if (!clientId) return;
    leaveMutation.mutate(
      { clientId },
      {
        onSuccess: () => {
          setPosition(null);
          setProxyUrl(null);
          setAskCount(0);
          setMaxAsks(null);
        },
      },
    );
  };

  const handleRelease = (wantsMore: boolean) => {
    if (!clientId) return;
    releaseMutation.mutate(
      { clientId, data: { wantsMore } },
      {
        onSuccess: (data) => {
          if (!data.requeued) {
            setProxyUrl(null);
            setAskCount(0);
            setMaxAsks(null);
            setMachineName(null);
          }
          toast({ title: data.message });
        },
        onError: () => {
          toast({ title: "Failed to release session", variant: "destructive" });
        },
      },
    );
  };

  const handleJoinAgain = () => {
    setProxyUrl(null);
    setEndedReason(null);
    setMachineName(null);
    handleJoin();
  };

  if (proxyUrl) {
    return (
      <div className="flex flex-col h-[100dvh] w-full bg-black overflow-hidden">
        <header className="h-14 bg-[#111] border-b border-white/10 flex items-center justify-between px-4 shrink-0 gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-2 w-2 rounded-full bg-green-500 animate-pulse shrink-0" />
            <span className="text-sm font-mono text-white/80 truncate">
              {endedReason ? "ASK LIMIT REACHED" : "SESSION ACTIVE"}{machineName ? ` · ${machineName}` : ""}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-mono text-white/50 flex items-center gap-1">
              <MessageSquare className="h-3 w-3" />
              {askCount}/{maxAsks ?? "—"} asks
            </span>
            {endedReason ? (
              <Button
                size="sm"
                onClick={handleJoinAgain}
                disabled={joinMutation.isPending}
              >
                Join Queue Again
              </Button>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-white/20 text-white/70 hover:text-white hover:bg-white/10"
                  onClick={() => handleRelease(true)}
                  disabled={releaseMutation.isPending}
                  title="Release this session and rejoin the queue"
                >
                  <RefreshCw className="h-3.5 w-3.5 mr-1" />
                  Done & Requeue
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => handleRelease(false)}
                  disabled={releaseMutation.isPending}
                >
                  Done
                </Button>
              </>
            )}
          </div>
        </header>
        <iframe
          src={sessionUrl(proxyUrl)}
          className="flex-1 w-full border-0"
          title="Open WebUI"
        />
      </div>
    );
  }

  return (
    <Layout>
      <div className="flex-1 flex flex-col items-center justify-center p-6 bg-muted/30">
        <div className="max-w-md w-full bg-card border rounded-xl shadow-lg p-8 text-center space-y-6">
          <div className="mx-auto w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mb-4">
            <Zap className="h-8 w-8 text-primary" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight">AI Access Queue</h1>
          <p className="text-muted-foreground">
            Connect to the available pool of local LLM host machines.
          </p>

          <div className="py-6 border-y border-dashed">
            {position !== null ? (
              <div className="space-y-2">
                <div className="text-sm font-bold tracking-widest text-muted-foreground uppercase">
                  Current Position
                </div>
                <div className="text-7xl font-mono font-bold tracking-tighter">
                  {position}
                </div>
                <div className="text-sm text-primary flex items-center justify-center gap-2 animate-pulse mt-4">
                  <Loader2 className="h-4 w-4 animate-spin" /> Waiting for slot
                </div>
              </div>
            ) : (
              <div className="text-muted-foreground font-mono">Not in queue</div>
            )}
          </div>

          <div className="flex flex-col gap-3">
            {position !== null ? (
              <Button
                variant="outline"
                size="lg"
                className="w-full"
                onClick={handleLeave}
                disabled={leaveMutation.isPending}
              >
                {leaveMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Leave Queue"
                )}
              </Button>
            ) : (
              <Button
                size="lg"
                className="w-full text-lg h-14"
                onClick={handleJoin}
                disabled={joinMutation.isPending}
              >
                {joinMutation.isPending ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  "Join Queue"
                )}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Layout>
  );
}
