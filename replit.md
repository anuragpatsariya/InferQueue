# LLM Router

A queueing reverse proxy that shares a pool of host machines running Open WebUI.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server
- `PORT=5173 BASE_PATH=/ pnpm --filter @workspace/llm-router run dev` — run the frontend
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from `lib/api-spec/openapi.yaml`
- Required API env: `PORT`, `ADMIN_PASSWORD`
- Production proxy env: `SESSION_PROXY_URL_TEMPLATE`, `ROUTER_PUBLIC_ORIGIN`
- Optional state file: `ROUTER_STATE_FILE` (default `.llm-router-state.json`)

## Stack

- pnpm workspaces, Node.js 20+, TypeScript 5.9
- API: Express 5 + ws
- Frontend: React + Vite + Tailwind + React Query
- Validation/codegen: OpenAPI + Orval + Zod
- Persistence: small atomic JSON state file; no database server
- Host integration: dependency-free Node host agent in `artifacts/host-agent`

## Where things live

- `artifacts/api-server/src/lib/scheduler.ts` — FIFO assignment, session termination, idle and heartbeat sweeps
- `artifacts/api-server/src/routes/proxy.ts` — session-subdomain proxy, ask accounting, trusted identity injection
- `artifacts/api-server/src/lib/persistence.ts` — JSON persistence for settings and machine registrations
- `artifacts/host-agent/host-agent.mjs` — host registration, heartbeat, CPU/memory metrics, authenticated Open WebUI proxy
- `lib/api-spec/openapi.yaml` — source of truth for the REST contract

## Architecture decisions

- Open WebUI must be proxied at the root of a hostname, so production sessions use per-client wildcard subdomains rather than path-based proxying.
- Queue and active-session state are ephemeral; machine registrations and runtime settings are persisted as JSON.
- One user holds one slot. A configurable number of completion POSTs are allowed before the session closes.
- Hosts should run the host agent. Browser registration is only a development/trusted-network fallback.
- The host agent is the trust boundary: it checks the per-machine router token and forwards trusted user identity headers to loopback Open WebUI.

## Gotchas

- Run `pnpm --filter @workspace/api-spec run codegen` after editing `openapi.yaml`.
- Do not expose Open WebUI directly to the internet when trusted-header auth is enabled; expose only the host agent.
- Ask counting is endpoint-based, not token-based. Regenerations count as separate asks.
- Idle time is measured from assignment or the most recent ask, not mouse/keyboard activity.
