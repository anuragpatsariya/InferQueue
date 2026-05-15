# LLM Router

A central router that lets a group of users share a pool of host machines running [Open WebUI](https://github.com/open-webui/open-webui). Users join a single FIFO queue from one URL; the router assigns each user to the least-loaded available machine and proxies their chat session through. Host owners contribute their machines to the pool from a simple web page.

## What's in the box

- **Queue page (`/`)** — Users click *Join Queue*, watch their position update live, and get auto-routed to a free machine.
- **Host page (`/host`)** — Machine owners register their Open WebUI instance and stay connected with a heartbeat.
- **Control Tower (`/admin`)** — Password-protected dashboard showing the pool, the queue, and active sessions. Operators can kick sessions, requeue users, or remove machines.
- **Per-user limits** — Each user can hold at most 2 concurrent chat slots; the scheduler hands out one slot at a time in true FIFO order.
- **Live updates** — Queue position, machine status, and session events stream over WebSocket.

---

## For service operators — installing the router

The router is the central server that everyone connects to.

### Option A: Deploy on Replit (recommended)

1. Open this project in Replit.
2. In the **Secrets** pane, set:
   - `ADMIN_PASSWORD` — your password for the Control Tower. Required.
   - `MACHINE_REG_TOKEN` — a long random string. Strongly recommended; without it, anyone who finds the URL can add a machine to your pool. Hosts will need to send this as the `X-Registration-Token` header when they register.
3. Click **Publish** and pick a deployment plan. Replit handles building, hosting, TLS, and the health check.
4. Your service is now live at `https://your-app.replit.app`.

### Option B: Run it yourself

Requirements: Node.js 20+, pnpm 9+.

```bash
git clone <this-repo>
cd <this-repo>
pnpm install

export ADMIN_PASSWORD="choose-a-strong-password"
export MACHINE_REG_TOKEN="long-random-string"        # optional but recommended
export PORT=3000                                     # router HTTP port

pnpm --filter @workspace/api-server build
pnpm --filter @workspace/api-server start
```

In a second shell, build and serve the frontend:

```bash
pnpm --filter @workspace/llm-router build
# then serve the dist/ folder behind your reverse proxy of choice
```

Put the API and the frontend behind the same hostname (or set up a reverse proxy so `/api/*` and `/api/ws` go to the API server and everything else goes to the static build). TLS termination is your responsibility in this mode.

### Verifying the install

- Visit `/admin` and log in with `ADMIN_PASSWORD`. You should see an empty Host Pool and an empty Queue.
- Visit `/` in another tab and confirm the queue page loads.

---

## For host owners — adding a machine to the pool

You'll need a machine with a GPU (or CPU if you're patient) and the public URL of the router service from the operator (e.g. `https://your-app.replit.app`).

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

You only need a URL from the operator (e.g. `https://your-app.replit.app`).

1. Open the URL in your browser.
2. Click **Join Queue**. You'll see your position update live.
3. When a slot opens, the chat interface loads in the same page. Use it like normal Open WebUI.
4. Click **Done** when you're finished so the slot frees up for the next person. Click **Request another slot** if you want a second concurrent chat (max 2 per user).

Your client ID is stored in your browser; closing the tab while you have an active session keeps the slot until the operator kicks it or you return and click Done.

---

## Architecture at a glance

```
                           ┌─────────────────────┐
   Users ─── /            │                     │      Hosts ─── /host
   Admin ─── /admin  ───► │   LLM Router        │ ◄───  (browser tab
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

- **Backend** — Node.js + Express + `ws`, bundled with esbuild.
- **Frontend** — React + Vite + Tailwind + shadcn/ui.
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
