# LLM Router

A central router that lets a group share a pool of machines running [Open WebUI](https://github.com/open-webui/open-webui). Users join one FIFO queue, receive a temporary isolated chat session, and are automatically requeued or disconnected when their session ends. Host owners contribute machines through a lightweight host agent.

## What it does

- **Queue page (`/`)** — users join a FIFO queue and are routed when capacity opens.
- **One slot per user** — every assigned user gets one Open WebUI session.
- **Configurable ask limit** — each session allows a configurable number of completion requests (default 5). Regenerations count as asks. The final response is allowed to finish, then the session closes.
- **Idle and disconnect expiry** — connected sessions expire after a configurable number of minutes without an active ask (default 15). Disconnected users get a short reconnection grace period before their queue entry or session is released.
- **Host page (`/host`)** — manual host registration fallback. Production hosts should use the host agent.
- **Control Tower (`/admin`)** — password-protected dashboard with pool, queue, session, runtime settings, kick/requeue, remove-user, and remove-machine controls.
- **Per-user Open WebUI identity** — the router injects trusted identity headers so each queue client gets a stable pseudonymous Open WebUI user on a given host without exposing the reusable router client ID to that host.
- **Host agent** — reports real CPU/memory, heartbeats independently of a browser tab, and prevents direct public access from bypassing the router.
- **Lightweight persistence** — machine registrations and admin settings survive restart in a small JSON state file. Queue entries and active sessions are intentionally ephemeral.
- **Live updates** — queue position, machine status, and session events stream over WebSocket.

## Architecture

```
Users ─► router.example.com ─┐
                             │  queue/admin/host UI + API
Admin ─► router.example.com ─┘
              │
              │ session assignment
              ▼
   <session-id>.sessions.example.com
              │
              │ authenticated reverse proxy
              ▼
       host agent on host machine
              │
              ▼
       Open WebUI on 127.0.0.1
```

Open WebUI [cannot run under a subpath](https://docs.openwebui.com/faq/): it generates root-relative `/api`, `/ws`, and asset URLs. Production deployments therefore use **opaque session-specific subdomains** rather than `/api/proxy/:clientId/` paths, so upstream hosts never receive the reusable queue client ID in the iframe origin. The legacy path proxy remains only as a development fallback.

## Operator setup

### Requirements

- Node.js 20+
- pnpm 9+
- One primary hostname, such as `router.example.com`
- One wildcard hostname, such as `*.sessions.example.com`
- TLS for both hostnames (normally a wildcard certificate)
- No external database

### Build

```bash
git clone <this-repo> llm-router
cd llm-router
pnpm install
pnpm --filter @workspace/api-spec run codegen
pnpm --filter @workspace/api-server run build
PORT=5173 BASE_PATH=/ pnpm --filter @workspace/llm-router run build
```

Outputs:

- `artifacts/api-server/dist/index.mjs` — API, scheduler, WebSocket, and reverse proxy
- `artifacts/llm-router/dist/public/` — static frontend
- `artifacts/host-agent/host-agent.mjs` — dependency-free host agent

### API environment variables

| Variable | Required | Description |
|---|---:|---|
| `PORT` | yes | API/proxy listen port, such as `8080`. |
| `ADMIN_PASSWORD` | yes | Password for `/admin`. |
| `SESSION_PROXY_URL_TEMPLATE` | production | Session URL template containing `{sessionId}`, such as `https://{sessionId}.sessions.example.com`. |
| `ROUTER_PUBLIC_ORIGIN` | production | Main UI origin, such as `https://router.example.com`; used in proxied CSP frame rules. |
| `MACHINE_REG_TOKEN` | production | Shared registration secret required when hosts register. |
| `ROUTER_STATE_FILE` | no | JSON state path. Default: `.llm-router-state.json` in the server working directory. |
| `TLS_CERT_FILE` / `TLS_KEY_FILE` | direct TLS | PEM certificate/key when the API terminates TLS itself. Omit both when a reverse proxy terminates TLS. |
| `PROXY_TLS_CA_FILE` | private CA | PEM CA bundle used to trust HTTPS host agents signed by an internal/private CA. |
| `TRUST_PROXY` | behind proxy | Express trust-proxy value, normally `1` when the documented reverse proxy is the only entrypoint. Needed for accurate client-IP admin rate limiting. |
| `PROXY_TLS_INSECURE` | no | Development-only escape hatch for upstream HTTPS endpoints with self-signed certificates. Prefer `PROXY_TLS_CA_FILE`; forbidden when `NODE_ENV=production`. |
| `ALLOW_INSECURE_MACHINE_HTTP` | no | Development/trusted-network escape hatch for non-loopback HTTP machine URLs. HTTPS is required otherwise; forbidden when `NODE_ENV=production`. |
| `LOG_LEVEL` | no | `debug`, `info`, `warn`, or `error`. |
| `NODE_ENV` | no | Use `production` for structured production logs. |

When `NODE_ENV=production`, the API refuses to start unless admin auth, machine registration auth, HTTPS session/public origins, and the wildcard session template are configured; insecure HTTP machine registration and disabled upstream certificate verification are rejected.

Example:

```bash
cd artifacts/api-server
export PORT=8080
export ADMIN_PASSWORD='choose-a-strong-password'
export MACHINE_REG_TOKEN='long-random-string'
export SESSION_PROXY_URL_TEMPLATE='https://{sessionId}.sessions.example.com'
export ROUTER_PUBLIC_ORIGIN='https://router.example.com'
export ROUTER_STATE_FILE='/var/lib/llm-router/state.json'
export TRUST_PROXY=1
export NODE_ENV=production
node --enable-source-maps dist/index.mjs
```

The example above assumes the reverse proxy terminates TLS. If the API should terminate TLS directly instead, also set:

```bash
export TLS_CERT_FILE=/path/to/fullchain.pem
export TLS_KEY_FILE=/path/to/privkey.pem
```

`TLS_CERT_FILE` and `TLS_KEY_FILE` must be set together. The server enforces TLS 1.2 or newer. Omit `TRUST_PROXY` in direct-TLS mode; the API ignores it there so clients cannot spoof rate-limiting addresses. When host agents use certificates from an internal CA, set `PROXY_TLS_CA_FILE` to that CA bundle rather than disabling certificate verification.

### Reverse proxy

The primary hostname serves the static frontend and `/api/*`. The wildcard session hostname forwards everything to the API server while preserving the original `Host` header.

Nginx example:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl http2;
    server_name router.example.com;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy no-referrer always;

    ssl_certificate     /etc/letsencrypt/live/example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;

    location /api/ {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_buffering off;
        proxy_read_timeout 3600s;
    }

    root /var/www/llm-router;
    index index.html;
    location / {
        try_files $uri $uri/ /index.html;
    }
}

server {
    listen 443 ssl http2;
    server_name *.sessions.example.com;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header Referrer-Policy no-referrer always;

    ssl_certificate     /etc/letsencrypt/live/example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        # Preserve the client-specific subdomain; the router uses it to resolve the session.
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_buffering off;
        proxy_read_timeout 3600s;
        client_max_body_size 100m;
    }
}
```

DNS must resolve every `*.sessions.example.com` name to this proxy. TLS normally requires a wildcard certificate.

### systemd example

`/etc/systemd/system/llm-router.service`:

```ini
[Unit]
Description=LLM Router API server
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/llm-router/artifacts/api-server
EnvironmentFile=/etc/llm-router.env
ExecStart=/usr/bin/node --enable-source-maps dist/index.mjs
Restart=on-failure
RestartSec=5
User=llm-router

[Install]
WantedBy=multi-user.target
```

## Host owner setup

The recommended host architecture is:

1. Open WebUI listens only on loopback.
2. The host agent listens locally and is the only service exposed through the tunnel.
3. The tunnel points at the host agent, not directly at Open WebUI.
4. The router authenticates to the host agent using the per-machine token.
5. The host agent strips that token and forwards only router-supplied trusted user identity headers to Open WebUI.

### 1. Run Open WebUI with trusted headers

```bash
docker run -d \
  -p 127.0.0.1:3000:8080 \
  -e WEBUI_AUTH_TRUSTED_EMAIL_HEADER=X-User-Email \
  -e WEBUI_AUTH_TRUSTED_NAME_HEADER=X-User-Name \
  -v open-webui:/app/backend/data \
  --name open-webui --restart always \
  ghcr.io/open-webui/open-webui:main
```

Keep Open WebUI authentication enabled. Do not expose port 3000 publicly.

### 2. Copy and run the host agent

The agent is a single dependency-free Node script: `artifacts/host-agent/host-agent.mjs`. Copy it to the host, then run:

```bash
export ROUTER_URL='https://router.example.com'
export REGISTRATION_TOKEN='long-random-string-from-operator'
export PUBLIC_URL='https://host-agent.example.net'
export OPEN_WEBUI_URL='http://127.0.0.1:3000'
export MACHINE_NAME='RTX-4090-Living-Room'
export MAX_SLOTS=1
export LISTEN_PORT=3100
node host-agent.mjs
```

For direct TLS on the host agent, use an HTTPS `PUBLIC_URL` and provide a certificate/key pair:

```bash
export PUBLIC_URL='https://host-agent.example.net'
export TLS_CERT_FILE=/path/to/host-agent-fullchain.pem
export TLS_KEY_FILE=/path/to/host-agent-privkey.pem
node host-agent.mjs
```

If the router or host-agent certificates use an internal CA, install that CA in the system trust store or start Node with `NODE_EXTRA_CA_CERTS=/path/to/internal-ca.pem`. Configure `PROXY_TLS_CA_FILE` on the router so it trusts host-agent certificates without disabling verification.

`PUBLIC_URL` must be the public tunnel URL that forwards to the agent's port (`3100`), not the Open WebUI port. The agent stores its machine ID, token, and registered public URL in `.llm-host-agent-state.json` in its working directory unless `STATE_FILE` is set; if `PUBLIC_URL` changes, it re-registers so the router does not keep routing sessions to the old endpoint.

The agent:

- registers the machine once and reuses the registration across restarts
- heartbeats every 10 seconds
- reports real CPU and memory utilization
- rejects requests without the per-machine router token
- requires router-injected trusted user identity headers
- proxies HTTP and WebSocket traffic to loopback Open WebUI

To retire a machine, stop the agent and remove the machine in `/admin`; it otherwise remains visible as offline because registrations are persistent. Deleting the agent state file causes the next start to register as a new machine.

### Browser registration fallback

`/host` still supports manual registration. It now accepts the registration token when `MACHINE_REG_TOKEN` is enabled. This mode is only for development or trusted private networks because:

- closing the browser tab stops heartbeats
- browsers cannot report host CPU/memory
- it cannot enforce the host-agent machine-token boundary
- non-loopback HTTP machine URLs require `ALLOW_INSECURE_MACHINE_HTTP=true` because machine tokens otherwise cross the network in plaintext
- loopback HTTP is recognized only for literal `127.0.0.0/8` or `::1` addresses; use `127.0.0.1` rather than a `localhost` hostname for local manual registration

## End-user behavior

1. Open the router URL.
2. Click **Join Queue**.
3. When assigned, use Open WebUI normally.
4. A session ends when the user clicks **Done**, reaches the ask limit, is idle too long, remains disconnected past the reconnection grace period, is kicked, or the machine goes offline.
5. Click **Done & Requeue** to release the current slot and enter the queue again.

Ask counting is endpoint-based: POSTs to Open WebUI completion endpoints such as `/api/chat/completions`, `/api/v1/messages`, and Ollama/OpenAI-compatible completion routes each consume one ask.

## Persistence model

The router intentionally uses a small atomic JSON file rather than Postgres:

- persisted: machine registrations, machine tokens, runtime settings
- not persisted: waiting queue, active sessions, live capacity

After restart, registered machines come back offline and become online again when their host agents heartbeat. Queue users and active users must join again. This is the resource-effective fit for the router because runtime scheduling state is transient and there is no relational data model.

The unused Postgres/Drizzle scaffold was removed rather than replaced with a database service.

## Admin console

`/admin` requires `ADMIN_PASSWORD`. Successful login creates a random bearer token that expires after 24 hours or when the API restarts; repeated failed logins are rate-limited. Operators can:

- inspect queue depth, active sessions, machine health, CPU/memory, and slot use
- change asks per session and idle timeout without restarting
- remove waiting users
- kick active sessions
- end sessions and requeue their users
- remove machines from the pool

Settings changes apply immediately, including to active sessions' subsequent asks.

## Local development

```bash
pnpm install
pnpm --filter @workspace/api-spec run codegen

# Terminal 1
PORT=8080 \
ADMIN_PASSWORD=dev \
SESSION_PROXY_URL_TEMPLATE='http://{sessionId}.lvh.me:8080' \
ROUTER_PUBLIC_ORIGIN='http://localhost:5173' \
pnpm --filter @workspace/api-server run dev

# Terminal 2
PORT=5173 BASE_PATH=/ pnpm --filter @workspace/llm-router run dev
```

Open `http://localhost:5173/`. Vite proxies `/api` to `127.0.0.1:8080`. `lvh.me` resolves subdomains to loopback, so session URLs such as `http://<session-id>.lvh.me:8080` reach the API server directly with the required wildcard host.

## Project layout

```
artifacts/
  api-server/        Express API, scheduler, WebSocket, reverse proxy
  host-agent/        Dependency-free machine agent and secure upstream proxy
  llm-router/        React frontend (queue, host, admin pages)
  mockup-sandbox/    Component preview server (design-time only)
lib/
  api-spec/          OpenAPI source + Orval config
  api-client-react/  Generated React Query hooks
  api-zod/           Generated Zod schemas
```

## Tech stack

- Backend: Node.js, Express, `ws`, esbuild
- Frontend: React, Vite, Tailwind, shadcn/ui, React Query
- API contract: OpenAPI 3 + Orval-generated hooks and Zod schemas
- State: in-memory runtime state plus atomic JSON persistence
