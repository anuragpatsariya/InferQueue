# LLM Router

A central router that lets a group of users share a pool of host machines running [Open WebUI](https://github.com/open-webui/open-webui). Users join a single FIFO queue from one URL; the router assigns each user to the least-loaded available machine and proxies their chat session through. Host owners contribute their machines to the pool from a simple web page.

## What's in the box

- **Queue page (`/`)** — Users click *Join Queue*, watch their position update live, and get auto-routed to a free machine.
- **Host page (`/host`)** — Machine owners register their Open WebUI instance and stay connected with a heartbeat.
- **Control Tower (`/admin`)** — Password-protected dashboard showing the pool, the queue, and active sessions. Operators can kick sessions, requeue users, or remove machines.
- **Per-user limits** — Each user can hold at most 2 concurrent chat slots; the scheduler hands out one slot at a time in true FIFO order.
- **Live updates** — Queue position, machine status, and session events stream over WebSocket.

---

## For service operators — running the router

The router is two processes:

- **API server** (`@workspace/api-server`) — Node.js + Express + WebSocket. Handles registration, the queue, sessions, admin auth, and proxies traffic to host machines.
- **Frontend** (`@workspace/llm-router`) — Static React app (Vite build). Served as plain HTML/JS/CSS files.

Put both behind a single reverse proxy (Caddy, nginx, Traefik — whichever you like). Nothing in the stack is tied to any particular host.

### Requirements

- Node.js **20+**
- pnpm **9+** (`npm i -g pnpm`)
- A public hostname with TLS (Let's Encrypt via Caddy/nginx works fine)
- No database required — everything is in memory

### Install & build

```bash
git clone <this-repo> llm-router
cd llm-router
pnpm install

# Build both pieces
pnpm --filter @workspace/api-spec run codegen
pnpm --filter @workspace/api-server run build
PORT=5173 BASE_PATH=/ pnpm --filter @workspace/llm-router run build
```

That produces:
- `artifacts/api-server/dist/index.mjs` — the Node bundle
- `artifacts/llm-router/dist/public/` — the static frontend

`PORT` and `BASE_PATH` are only consulted at build time for the frontend (Vite uses `BASE_PATH` to write correct asset URLs). Use `BASE_PATH=/` if you serve at the root of a hostname; use e.g. `BASE_PATH=/router/` if you serve under a subpath.

### Environment variables

| Variable | Where | Required | Description |
|---|---|---|---|
| `PORT` | api-server | yes | Port the API listens on (e.g. `8080`). |
| `ADMIN_PASSWORD` | api-server | yes | Password for the Control Tower at `/admin`. |
| `MACHINE_REG_TOKEN` | api-server | recommended | Long random string. If set, hosts must send it as `X-Registration-Token` to register. Without it, anyone who finds your URL can add a machine to your pool. |
| `PROXY_TLS_INSECURE` | api-server | no | Set to `true` only if you proxy to an HTTPS host with a self-signed cert. Default is to verify certificates. |
| `LOG_LEVEL` | api-server | no | `debug` / `info` / `warn` / `error`. Default `info`. |
| `NODE_ENV` | api-server | no | Set to `production` to disable pretty log formatting. |

### Run the API server

```bash
cd artifacts/api-server
export PORT=8080
export ADMIN_PASSWORD="choose-a-strong-password"
export MACHINE_REG_TOKEN="long-random-string"
export NODE_ENV=production
node --enable-source-maps dist/index.mjs
```

### Serve the frontend

The frontend is just static files. Serve `artifacts/llm-router/dist/public/` with whatever you already use (nginx, Caddy, Apache, even `npx serve`).

### Reverse proxy

Both pieces must live behind the **same hostname** so the frontend's same-origin calls to `/api/*` and `/api/ws` reach the API server, and so the proxy URLs (`/api/proxy/:clientId/*`) work for end users.

Nginx example (`/etc/nginx/sites-available/llm-router`):

```nginx
server {
    listen 443 ssl http2;
    server_name router.example.com;

    ssl_certificate     /etc/letsencrypt/live/router.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/router.example.com/privkey.pem;

    # API + WebSocket (must come before the static catch-all)
    location /api/ {
        proxy_pass         http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        # WebSocket upgrades
        proxy_set_header   Upgrade           $http_upgrade;
        proxy_set_header   Connection        "upgrade";
        # Disable buffering so streaming chat responses flow through
        proxy_buffering    off;
        proxy_read_timeout 3600s;
    }

    # Frontend (static build)
    root /var/www/llm-router;
    index index.html;
    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

Caddyfile equivalent:

```
router.example.com {
    handle /api/* {
        reverse_proxy 127.0.0.1:8080
    }
    handle {
        root * /var/www/llm-router
        try_files {path} /index.html
        file_server
    }
}
```

### Run as a service (systemd)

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

`/etc/llm-router.env`:

```
PORT=8080
ADMIN_PASSWORD=choose-a-strong-password
MACHINE_REG_TOKEN=long-random-string
NODE_ENV=production
```

Enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now llm-router
```

### Verifying the install

- `curl https://router.example.com/api/health` should return 200 (or any non-5xx).
- Visit `https://router.example.com/admin` and sign in with `ADMIN_PASSWORD`. You should see an empty Host Pool and an empty Queue.
- Visit `https://router.example.com/` in another tab and confirm the queue page loads.

---

## For host owners — adding a machine to the pool

You'll need a machine with a GPU (or CPU if you're patient) and the public URL of the router service from the operator (e.g. `https://router.example.com`).

### 1. Run Open WebUI on your machine

The standard Docker command works:

```bash
docker run -d -p 3000:8080 \
  -v open-webui:/app/backend/data \
  --name open-webui --restart always \
  ghcr.io/open-webui/open-webui:main
```

Open `http://localhost:3000` once to confirm it boots, then create at least one model so users have something to chat with.

### 2. Make your machine reachable from the router

The router lives on the public internet, so it needs a way to reach Open WebUI on your machine. Pick whichever of these you're comfortable with:

- **Tailscale Funnel** (free, easiest) — gives you a stable `https://yourbox.your-tailnet.ts.net` URL.
- **Cloudflare Tunnel** (`cloudflared`) — same idea, also free.
- **ngrok** — quickest for testing.
- **Port forward + DDNS** — works if you control your home router.

You should end up with a URL the public internet can hit, like `https://yourbox.your-tailnet.ts.net` or `http://203.0.113.5:3000`.

> Don't expose Open WebUI to the public without a tunnel/auth — anyone could hit it directly otherwise.

### 3. Register on the router

1. On the host machine, open `https://<router-url>/host` in a browser.
2. Fill out:
   - **Machine Name** — anything memorable, e.g. `RTX-4090-Living-Room`.
   - **Open WebUI URL** — the public URL from step 2.
   - **Max Concurrent Slots** — how many users this machine can serve at once (start with 1–2 and tune from there).
   - **Registration Token** — paste the `MACHINE_REG_TOKEN` your operator gave you, if they set one.
3. Click **Register & Connect**. Leave the page open.

That browser tab is what keeps your machine in the pool. It sends a heartbeat every 10 seconds; if you close it, your machine drops out of the pool ~30 seconds later. The page also shows live slots used, CPU, and memory so you can see what's happening.

To take your machine offline, just close the tab (or click **Deregister** on the page).

---

## For end users — using the service

You only need a URL from the operator (e.g. `https://router.example.com`).

1. Open the URL in your browser.
2. Click **Join Queue**. You'll see your position update live.
3. When a slot opens, the chat interface loads in the same page. Use it like normal Open WebUI.
4. Click **Done** when you're finished so the slot frees up for the next person. Click **Request another slot** if you want a second concurrent chat (max 2 per user).

Your client ID is stored in your browser; closing the tab while you have an active session keeps the slot until the operator kicks it or you return and click Done.

---

## Architecture at a glance

```
                           ┌─────────────────────┐
   Users ─── /             │                     │      Hosts ─── /host
   Admin ─── /admin  ───►  │   LLM Router        │ ◄───  (browser tab
                           │   (this app)        │        sending heartbeats)
                           │                     │
                           │  • FIFO queue       │
                           │  • Pool registry    │
                           │  • Session manager  │
                           │  • HTTP+WS proxy    │
                           └──────────┬──────────┘
                                      │
                  proxied chat traffic │
                                      ▼
                           ┌─────────────────────┐
                           │   Open WebUI        │
                           │   on host machine   │
                           └─────────────────────┘
```

## Tech stack

- **Backend** — Node.js + Express + `ws`, bundled with esbuild. No database.
- **Frontend** — React + Vite + Tailwind + shadcn/ui. Static build.
- **API contract** — OpenAPI 3 (`lib/api-spec/openapi.yaml`), with React Query hooks and Zod validators generated by Orval.
- **Monorepo** — pnpm workspaces.

## Project layout

```
artifacts/
  api-server/        Express + WebSocket router
  llm-router/        React frontend (queue, host, admin pages)
  mockup-sandbox/    Component preview server (design-time only)
lib/
  api-spec/          OpenAPI source + Orval codegen config
  api-client-react/  Generated React Query hooks
  api-zod/           Generated Zod schemas
```

## Local development

If you want to run the stack on your own machine for development:

```bash
pnpm install
pnpm --filter @workspace/api-spec run codegen

# Terminal 1 — API server (rebuilds on every start)
PORT=8080 ADMIN_PASSWORD=dev pnpm --filter @workspace/api-server run dev

# Terminal 2 — frontend with hot reload
PORT=5173 BASE_PATH=/ pnpm --filter @workspace/llm-router run dev
```

Then open `http://localhost:5173/`. The frontend talks to the API via same-origin `/api/*`, so for local dev you'll want a tiny proxy or the same nginx/Caddy setup pointed at `127.0.0.1:5173` and `127.0.0.1:8080`.
