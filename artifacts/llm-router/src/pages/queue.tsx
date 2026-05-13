import { useEffect, useState, useRef } from "react";
import { Layout } from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { useJoinQueue, useLeaveQueue, useReleaseSession } from "@workspace/api-client-react";
import { Loader2, Zap } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

export default function Queue() {
  const [clientId, setClientId] = useState<string | null>(localStorage.getItem("llm_client_id"));
  const [position, setPosition] = useState<number | null>(null);
  const [proxyUrl, setProxyUrl] = useState<string | null>(null);
  const [activeSessions, setActiveSessions] = useState(0);

  const joinMutation = useJoinQueue();
  const leaveMutation = useLeaveQueue();
  const releaseMutation = useReleaseSession();
  const { toast } = useToast();

  useEffect(() => {
    if (!clientId) return;

    const wsUrl = new URL(`/api/ws?clientId=${clientId}`, window.location.origin);
    wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
    
    const ws = new WebSocket(wsUrl.toString());

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === "queue_position") {
          setPosition(data.position);
        } else if (data.type === "session_assigned") {
          setProxyUrl(data.proxyUrl);
          setPosition(null);
        }
      } catch (e) {
        console.error("WS parse error", e);
      }
    };

    return () => {
      ws.close();
    };
  }, [clientId]);

  const handleJoin = () => {
    joinMutation.mutate({ data: { clientId: clientId || undefined } }, {
      onSuccess: (data) => {
        setClientId(data.clientId);
        localStorage.setItem("llm_client_id", data.clientId);
        setPosition(data.position);
        if (data.proxyUrl) {
          setProxyUrl(data.proxyUrl);
        }
      },
      onError: () => {
        toast({ title: "Failed to join queue", variant: "destructive" });
      }
    });
  };

  const handleLeave = () => {
    if (!clientId) return;
    leaveMutation.mutate({ clientId }, {
      onSuccess: () => {
        setPosition(null);
        setProxyUrl(null);
      }
    });
  };

  const handleRelease = () => {
    if (!clientId) return;
    releaseMutation.mutate({ clientId }, {
      onSuccess: (data) => {
        if (!data.requeued) {
          setProxyUrl(null);
        }
        toast({ title: data.message });
      }
    });
  };

  if (proxyUrl) {
    return (
      <div className="flex flex-col h-[100dvh] w-full bg-black overflow-hidden">
        <header className="h-12 bg-[#111] border-b border-white/10 flex items-center justify-between px-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-2 w-2 rounded-full bg-green-500 animate-pulse" />
            <span className="text-sm font-mono text-white/80">SESSION ACTIVE</span>
          </div>
          <Button size="sm" variant="destructive" onClick={handleRelease} disabled={releaseMutation.isPending}>
            Release Chat
          </Button>
        </header>
        <iframe src={proxyUrl} className="flex-1 w-full border-0" title="Open WebUI" />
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
                <div className="text-sm font-bold tracking-widest text-muted-foreground uppercase">Current Position</div>
                <div className="text-7xl font-mono font-bold tracking-tighter">{position}</div>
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
              <Button variant="outline" size="lg" className="w-full" onClick={handleLeave} disabled={leaveMutation.isPending}>
                Leave Queue
              </Button>
            ) : (
              <Button size="lg" className="w-full text-lg h-14" onClick={handleJoin} disabled={joinMutation.isPending}>
                {joinMutation.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : "Join Queue"}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Layout>
  );
}
