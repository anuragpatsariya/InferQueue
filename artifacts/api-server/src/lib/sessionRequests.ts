import type { ClientRequest } from "http";

const sessionRequests = new Map<string, Set<ClientRequest>>();

export function trackSessionRequest(clientId: string, request: ClientRequest): void {
  let requests = sessionRequests.get(clientId);
  if (!requests) {
    requests = new Set();
    sessionRequests.set(clientId, requests);
  }
  requests.add(request);

  request.once("close", () => {
    const current = sessionRequests.get(clientId);
    if (!current) return;
    current.delete(request);
    if (current.size === 0) sessionRequests.delete(clientId);
  });
}

export function closeSessionRequests(clientId: string): void {
  const requests = sessionRequests.get(clientId);
  if (!requests) return;
  sessionRequests.delete(clientId);
  for (const request of requests) {
    request.destroy();
  }
}
