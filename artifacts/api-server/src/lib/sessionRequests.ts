import type { ClientRequest, ServerResponse } from "http";

interface SessionHttp {
  requests: Set<ClientRequest>;
  responses: Set<ServerResponse>;
}

const sessionHttp = new Map<string, SessionHttp>();

function cleanup(clientId: string): void {
  const current = sessionHttp.get(clientId);
  if (current && current.requests.size === 0 && current.responses.size === 0) {
    sessionHttp.delete(clientId);
  }
}

export function trackSessionRequest(
  clientId: string,
  request: ClientRequest,
  response: ServerResponse,
): void {
  let tracked = sessionHttp.get(clientId);
  if (!tracked) {
    tracked = { requests: new Set(), responses: new Set() };
    sessionHttp.set(clientId, tracked);
  }
  tracked.requests.add(request);
  tracked.responses.add(response);

  request.once("close", () => {
    sessionHttp.get(clientId)?.requests.delete(request);
    cleanup(clientId);
  });
  response.once("close", () => {
    sessionHttp.get(clientId)?.responses.delete(response);
    cleanup(clientId);
  });
}

export function closeSessionRequests(clientId: string): void {
  const tracked = sessionHttp.get(clientId);
  if (!tracked) return;
  sessionHttp.delete(clientId);
  for (const request of tracked.requests) {
    request.destroy();
  }
  for (const response of tracked.responses) {
    response.destroy();
  }
}
