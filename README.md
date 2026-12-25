# InferQueue

InferQueue is a queueing reverse proxy for sharing a pool of privately hosted AI chat machines. It lets several people use a limited number of Open WebUI/Ollama machines fairly: users join one queue, receive a temporary isolated session when capacity is available, and rejoin the queue after their session ends.

End users only need a browser URL. They do **not** install Ollama, Open WebUI, Node.js, or any other software.

## What it does

- **Fair FIFO queue** — users wait in order and are assigned to the least-loaded available machine.
- **One slot per user** — each user can hold only one machine slot at a time.
- **Configurable ask limit** — an admin can choose how many completion requests each session allows (default: 5). The final answer is allowed to finish before the session closes.
- **Automatic cleanup** — sessions expire after idle time, disconnection, ask-limit exhaustion, admin action, or machine failure.
- **Multiple AI hosts** — each contributed computer runs Open WebUI/Ollama plus a lightweight host agent and can advertise one or more slots.
- **Multiple clients** — any number of users can open the same router URL from phones or computers; the router queues them fairly.
- **Admin console** — operators can inspect machines, sessions, queue depth, CPU/memory, and change runtime limits without restarting.
- **Secure host boundary** — host agents authenticate router traffic and prevent users from connecting directly to the model host.
- **Lightweight persistence** — machine registrations and settings survive router restart; queue entries and active sessions are intentionally temporary.

## Who needs to install what?

| Role | What they install | Purpose |
|---|---|---|
| Router operator | Node.js, pnpm, this repository, reverse proxy such as nginx | Runs the central queue, admin console, and session proxy. No GPU is required. |
| AI host owner | Ollama, Open WebUI, Docker or equivalent runtime, Node.js, `host-agent.mjs` | Contributes one computer's model capacity to the shared pool. |
| End user/client | Nothing | Opens the router URL in a modern browser and joins the queue. |
| Admin | Nothing beyond browser access | Opens `/admin` on the router URL and enters the admin password. |

## How the pieces connect

```
Many users' browsers ─► https://router.example.com ─► central InferQueue
                                                        │
                                                        │ assigns sessions
                                                        ▼
                                      https://<session-id>.sessions.example.com
                                                        │
                                                        │ authenticated proxy traffic
                        ┌───────────────────────────────┼───────────────────────────────┐
                        ▼                               ▼                               ▼
                host agent on machine 1         host agent on machine 2         host agent on machine N
                        │                               │                               │
                        ▼                               ▼                               ▼
                Open WebUI + Ollama             Open WebUI + Ollama             Open WebUI + Ollama
```

The router does not run the AI models itself. Model inference happens on the host machines. Open WebUI is the application layer that knows how to talk to Ollama; the host agent safely exposes Open WebUI to the router without exposing it directly to users.

Open WebUI [cannot run correctly under a subpath](https://docs.openwebui.com/faq/) because it uses root-relative `/api`, `/ws`, and asset URLs. Production deployments therefore use opaque session-specific subdomains such as `https://<session-id>.sessions.example.com`.

## System requirements

Windows, macOS, and Linux are supported for development, router operation, and AI hosts. The production reverse-proxy/service examples in this guide use Linux because that is the most common server deployment, but the Node.js application itself is cross-platform.

### Router machine

- Windows, macOS, or Linux supported by Node.js
- Node.js 22 LTS or newer recommended; minimum Node.js 20.11
- pnpm 9 or newer
- Git
- A public or private hostname for the main UI, such as `router.example.com`
- A wildcard hostname for sessions, such as `*.sessions.example.com`
- TLS certificates for both names in production
- A reverse proxy such as nginx, unless the API terminates TLS directly
- No GPU and no external database

The router is lightweight; model memory and compute requirements belong to the AI host machines.

### Each AI host machine

Absolute minimum for a small CPU-only host:

- Windows 10 22H2 or newer, macOS Sonoma 14 or newer, or a modern 64-bit Linux distribution
- 4 CPU cores
- 8 GB RAM
- 10 GB free disk space for Ollama, Open WebUI, and one small model
- Enough network bandwidth for model downloads and browser chat traffic

This minimum is suitable only for small 1B-3B models and light use. For a shared pool, 16 GB RAM, a fast SSD, and a supported GPU are strongly recommended.

Also required:

- Ollama installed and verified locally
- Open WebUI installed or run through Docker
- Docker Desktop on Windows/macOS, or Docker Engine on Linux, if using the documented Open WebUI container example
- Node.js 22 LTS or newer recommended; minimum Node.js 20.11, for the host agent
- Network connectivity from the router to the host agent's public URL
- Enough free memory/VRAM for the selected model and the number of slots you advertise

#### AI host memory and GPU sizing

A GPU is optional but strongly recommended. CPU-only inference works for small models but is much slower, especially with several simultaneous users.

| Model size | Minimum available memory | Recommended host memory | Approximate model download |
|---|---:|---:|---:|
| 1B-3B | 4 GB RAM/VRAM | 8 GB RAM | 1-2 GB |
| 7B-9B | 8 GB RAM/VRAM | 16 GB RAM | 4-6 GB |
| 13B-14B | 16 GB RAM/VRAM | 32 GB RAM | 8-10 GB |
| 33B-34B | 32 GB RAM/VRAM | 64 GB RAM | about 20 GB |
| 70B | about 42 GB RAM/VRAM | 64+ GB RAM; full GPU use requires more VRAM than the model file | about 40 GB |

These are practical planning values, not exact guarantees: quantization, context length, operating-system use, and concurrent requests change memory consumption. Leave extra room for Open WebUI, Docker, the operating system, and future model downloads. `MAX_SLOTS=1` is the safe initial setting because concurrent chat requests require additional memory and compute. Increase slots only after load-testing the exact model on that machine.

GPU support depends on the operating system and driver:

- **NVIDIA:** Ollama supports NVIDIA GPUs with compute capability 5.0 or newer. Current drivers are required; see Ollama's [hardware support matrix](https://docs.ollama.com/gpu).
- **AMD:** supported Radeon cards can use ROCm or Vulkan depending on the operating system and driver; see the same hardware matrix.
- **Apple Silicon:** M-series Macs use unified memory for GPU acceleration. Intel Macs are CPU-only and are not recommended for shared inference.
- **No GPU:** use small quantized models and expect slower responses.

Use `ollama ps` while a model is loaded to verify whether inference is using `GPU`, `CPU`, or a mixture. A model can be partially offloaded between system memory and VRAM, but full GPU residency is normally fastest.

### Clients

- Windows, macOS, Linux, Android, iOS, or any device with a modern browser
- JavaScript enabled
- No installation, GPU, account creation, or local model setup

## Download and install the application

### 1. Install prerequisites

On Windows, open PowerShell and install Git and Node.js:

```powershell
winget install --id Git.Git --exact
winget install --id OpenJS.NodeJS.LTS --exact
```

On macOS, install Git and Node.js with Homebrew:

```bash
brew install git node
```

On Linux, install Git and Node.js with your distribution's package manager or the official Node.js installer.

Close and reopen the terminal after installing Node.js, then verify the tools and install pnpm. These commands are the same on Windows PowerShell, macOS Terminal, and Linux:

```bash
node --version
npm install --global pnpm
pnpm --version
```

### 2. Download the repository

On the machine that will run the central router:

```bash
git clone https://github.com/anuragpatsariya/InferQueue.git
cd InferQueue
```

On Windows, run these commands in PowerShell. On macOS, run them in Terminal. The repository's install, codegen, and build scripts use Node.js helpers rather than Unix-only shell commands, so they work across all three operating systems.

### 3. Install dependencies and build

```bash
pnpm install
pnpm --filter "@workspace/api-spec" run codegen
pnpm run build
```

Important build outputs:

- `artifacts/api-server/dist/index.mjs` — API server, scheduler, WebSocket server, and reverse proxy
- `artifacts/llm-router/dist/public/` — static browser frontend
- `artifacts/host-agent/host-agent.mjs` — dependency-free agent copied to AI host machines

Windows displays the same paths with backslashes, but no path conversion is required inside the application.

## Production router setup

### 1. Create DNS names

Create DNS records pointing to the router machine or its reverse proxy:

```text
router.example.com          → router server IP
*.sessions.example.com      → router server IP
```

The wildcard record is required because every active session receives a unique hostname. Production TLS normally requires a wildcard certificate for `*.sessions.example.com` plus a certificate for the main router name. Certificate authorities usually require DNS validation for wildcard certificates.

### 2. Choose secrets

Generate strong values; do not reuse these examples. This works on Windows, macOS, and Linux after Node.js is installed:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run it once for `MACHINE_REG_TOKEN` and again if you want a random `ADMIN_PASSWORD`.

Every AI host owner needs the same `MACHINE_REG_TOKEN` once, during host registration. The per-machine token shown after registration is different and must be saved by the host owner if using manual registration.

### 3. Configure the API server

Create an environment file in a private location. Examples are `/etc/llm-router.env` on Linux, `/Users/<you>/llm-router.env` on macOS, or `C:\llm-router\llm-router.env` on Windows. The same file format works on every operating system:

```bash
PORT=8080
NODE_ENV=production
ADMIN_PASSWORD='replace-with-a-strong-password'
MACHINE_REG_TOKEN='replace-with-a-long-random-token'
SESSION_PROXY_URL_TEMPLATE='https://{sessionId}.sessions.example.com'
ROUTER_PUBLIC_ORIGIN='https://router.example.com'
ROUTER_STATE_FILE='/var/lib/llm-router/state.json'
TRUST_PROXY=1
```

`ROUTER_PUBLIC_ORIGIN` must exactly match the browser origin users open, including `https://` and without a trailing slash. Adjust `ROUTER_STATE_FILE` and certificate paths for your operating system; for example, use `C:\llm-router\state.json` on Windows.

When `NODE_ENV=production`, the server refuses to start if required security configuration is missing or if insecure HTTP machine registration/upstream certificate bypasses are enabled.

#### API environment variables

| Variable | Required | Description |
|---|---:|---|
| `PORT` | yes | API/proxy listen port, usually `8080`. |
| `ADMIN_PASSWORD` | yes | Password for `/admin`. |
| `MACHINE_REG_TOKEN` | production | Shared secret required when hosts register. |
| `SESSION_PROXY_URL_TEMPLATE` | production | Session URL template containing `{sessionId}`, such as `https://{sessionId}.sessions.example.com`. |
| `ROUTER_PUBLIC_ORIGIN` | production | Main UI origin, such as `https://router.example.com`. |
| `ROUTER_STATE_FILE` | no | JSON state path. Default: `.llm-router-state.json` in the server working directory. |
| `TLS_CERT_FILE` / `TLS_KEY_FILE` | direct TLS | PEM certificate/key when the API terminates TLS itself. Omit both when nginx terminates TLS. |
| `PROXY_TLS_CA_FILE` | private CA | PEM CA bundle used to trust HTTPS host agents signed by an internal/private CA. |
| `TRUST_PROXY` | behind proxy | Express trust-proxy value, normally `1` when nginx is the only public entrypoint. |
| `PROXY_TLS_INSECURE` | no | Development-only escape hatch for self-signed upstream HTTPS. Forbidden in production. |
| `ALLOW_INSECURE_MACHINE_HTTP` | no | Development/trusted-network escape hatch for non-loopback HTTP machine URLs. Forbidden in production. |
| `LOG_LEVEL` | no | `debug`, `info`, `warn`, or `error`. |

If the API terminates TLS directly instead of using nginx, also configure:

```bash
TLS_CERT_FILE=/path/to/fullchain.pem
TLS_KEY_FILE=/path/to/privkey.pem
```

Do not set `TRUST_PROXY` in direct-TLS mode; the API ignores it there so clients cannot spoof rate-limiting addresses.

### 4. Start the API server

Node.js can load the environment file directly. On Linux or macOS:

```bash
cd /path/to/InferQueue/artifacts/api-server
node --env-file=/etc/llm-router.env --enable-source-maps dist/index.mjs
```

On Windows PowerShell:

```powershell
cd C:\path\to\InferQueue\artifacts\api-server
node --env-file="C:\llm-router\llm-router.env" --enable-source-maps .\dist\index.mjs
```

Keep this process running. For a production server, configure the operating system to restart it after reboots or crashes. The Linux systemd example below is the recommended production arrangement. On macOS, use `launchd` or a Node.js process manager to run the same command. On Windows, use Task Scheduler or a service wrapper to run `node.exe` with the same arguments at startup.

For a Linux service, create `/etc/systemd/system/llm-router.service`:

```ini
[Unit]
Description=InferQueue API server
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

Then enable it:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now llm-router
```

### 5. Publish the browser frontend

Copy the contents of `artifacts/llm-router/dist/public/` into your web server's static document root. Linux example:

```bash
sudo mkdir -p /var/www/llm-router
sudo cp -r artifacts/llm-router/dist/public/* /var/www/llm-router/
```

Windows PowerShell example:

```powershell
New-Item -ItemType Directory -Force C:\www\llm-router
Copy-Item .\artifacts\llm-router\dist\public\* C:\www\llm-router -Recurse -Force
```

On macOS, copy the same files into the document root used by nginx, Caddy, Apache, or your chosen web server. The files are static and do not require Node.js in the web-server process.

### 6. Configure nginx

The primary hostname serves the static frontend and `/api/*`. The wildcard session hostname forwards everything to the API while preserving the unique session hostname. The nginx directives are the same across operating systems; only the certificate and document-root paths differ. This Linux example uses Let's Encrypt paths and `/var/www/llm-router`.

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

Any reverse proxy can be used if it supports HTTP long-lived streaming and WebSocket upgrades, preserves the `Host` header for session subdomains, and forwards the client protocol/IP correctly.

## Connect multiple AI model servers

Repeat this section on every computer that will contribute AI capacity.

### 1. Install Ollama and a model

Install Ollama before installing Open WebUI:

- **Windows:** install the Ollama Windows app from the [official download page](https://ollama.com/download). Windows 10 22H2 or newer is required. After installation, Ollama runs in the background and the `ollama` command is available in PowerShell.
- **macOS:** install the Ollama Mac app from the [official download page](https://ollama.com/download). macOS Sonoma 14 or newer is required. Apple Silicon Macs can use GPU acceleration; Intel Macs run CPU-only.
- **Linux:** use the [official Linux instructions](https://docs.ollama.com/linux), normally:

```bash
curl -fsSL https://ollama.com/install.sh | sh
```

Close and reopen the terminal if the `ollama` command is not found, then verify that Ollama and its local API are running. On Linux or macOS:

```bash
ollama --version
curl http://127.0.0.1:11434/api/version
```

On Windows PowerShell:

```powershell
ollama --version
Invoke-RestMethod http://127.0.0.1:11434/api/version
```

Pull a small model first so the initial verification is fast:

```bash
ollama pull llama3.2:3b
ollama run llama3.2:3b "Say hello in one sentence."
ollama ps
```

`ollama ps` shows whether the loaded model is using `GPU`, `CPU`, or a mixture. For production use, replace `llama3.2:3b` with a model appropriate for the machine using the sizing table above. Browse available models in the [Ollama model library](https://ollama.com/library), then pull the chosen model, for example:

```bash
ollama pull llama3.1
```

Models are stored locally on the host machine and can require tens of gigabytes of disk space. Do not expose Ollama port `11434` to the network; only local Open WebUI needs access to it.

### 2. Run Open WebUI with trusted headers

On Windows and macOS, install Docker Desktop first. Docker Desktop already provides the `host.docker.internal` name, so run this one-line command in PowerShell or Terminal:

```bash
docker run -d -p 127.0.0.1:3000:8080 -e OLLAMA_BASE_URL=http://host.docker.internal:11434 -e WEBUI_AUTH_TRUSTED_EMAIL_HEADER=X-User-Email -e WEBUI_AUTH_TRUSTED_NAME_HEADER=X-User-Name -v open-webui:/app/backend/data --name open-webui --restart always ghcr.io/open-webui/open-webui:main
```

On Linux Docker, add the host-gateway mapping explicitly:

```bash
docker run -d \
  -p 127.0.0.1:3000:8080 \
  --add-host=host.docker.internal:host-gateway \
  -e OLLAMA_BASE_URL=http://host.docker.internal:11434 \
  -e WEBUI_AUTH_TRUSTED_EMAIL_HEADER=X-User-Email \
  -e WEBUI_AUTH_TRUSTED_NAME_HEADER=X-User-Name \
  -v open-webui:/app/backend/data \
  --name open-webui --restart always \
  ghcr.io/open-webui/open-webui:main
```

Important safety rules:

- Keep Open WebUI listening on `127.0.0.1` or otherwise inaccessible from the network.
- Do not expose Ollama directly to the network.
- Do not disable Open WebUI authentication.
- Only the host agent should be able to reach Open WebUI.

### 3. Copy the host agent to the AI machine

Copy or download this one file from the repository:

```text
artifacts/host-agent/host-agent.mjs
```

Download it directly on Linux or macOS:

```bash
curl -L -o host-agent.mjs https://raw.githubusercontent.com/anuragpatsariya/InferQueue/main/artifacts/host-agent/host-agent.mjs
```

Download it directly on Windows PowerShell:

```powershell
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/anuragpatsariya/InferQueue/main/artifacts/host-agent/host-agent.mjs" -OutFile "host-agent.mjs"
```

It has no npm dependencies; it only requires Node.js. Git and pnpm are not needed on a host machine if you download just this file.

### 4. Expose only the host agent

The router must be able to reach the host agent at an HTTPS URL. You can do that with a direct public hostname/certificate or with a tunnel/reverse proxy. The public URL must forward to the host agent port, normally `3100`, and must support WebSockets.

For direct TLS on Linux or macOS:

```bash
export PUBLIC_URL='https://host-agent-1.example.net'
export TLS_CERT_FILE=/path/to/host-agent-fullchain.pem
export TLS_KEY_FILE=/path/to/host-agent-privkey.pem
```

On Windows PowerShell:

```powershell
$env:PUBLIC_URL='https://host-agent-1.example.net'
$env:TLS_CERT_FILE='C:\certs\host-agent-fullchain.pem'
$env:TLS_KEY_FILE='C:\certs\host-agent-privkey.pem'
```

If you use an internal/private certificate authority, install or reference that CA on the router:

```bash
# Router environment
PROXY_TLS_CA_FILE=/path/to/internal-ca.pem
```

For a tunnel or reverse proxy, point the public HTTPS hostname at the agent's local `3100` port. Do not point it at Open WebUI port `3000`.

### 5. Start and register the host agent

On Linux or macOS:

```bash
export ROUTER_URL='https://router.example.com'
export REGISTRATION_TOKEN='same-machine-reg-token-configured-on-router'
export PUBLIC_URL='https://host-agent-1.example.net'
export OPEN_WEBUI_URL='http://127.0.0.1:3000'
export MACHINE_NAME='RTX-4090-Living-Room'
export MAX_SLOTS=1
export LISTEN_PORT=3100
node host-agent.mjs
```

On Windows PowerShell:

```powershell
$env:ROUTER_URL='https://router.example.com'
$env:REGISTRATION_TOKEN='same-machine-reg-token-configured-on-router'
$env:PUBLIC_URL='https://host-agent-1.example.net'
$env:OPEN_WEBUI_URL='http://127.0.0.1:3000'
$env:MACHINE_NAME='RTX-4090-Living-Room'
$env:MAX_SLOTS='1'
$env:LISTEN_PORT='3100'
node .\host-agent.mjs
```

Keep this process running while the computer contributes capacity. If you expose port `3100` directly, allow only that port through the Windows/macOS/Linux firewall; do not expose Open WebUI port `3000` or Ollama port `11434`. A tunnel/reverse proxy may not require any inbound firewall opening.

Use a distinct `MACHINE_NAME` for every host. `MAX_SLOTS` controls how many simultaneous users that machine can serve. Start with `1` unless you know the machine can handle more concurrent model sessions.

The agent:

- registers itself with the router
- stores its machine ID, token, and public URL in `.llm-host-agent-state.json`
- sends a heartbeat every 10 seconds
- reports real CPU and memory utilization
- rejects direct requests that do not include the per-machine router token
- proxies approved HTTP and WebSocket traffic to loopback Open WebUI

If `PUBLIC_URL` changes, the agent re-registers so the router does not continue sending users to an old endpoint. To run multiple independent agents on one computer, give each a distinct `STATE_FILE`, `LISTEN_PORT`, `PUBLIC_URL`, and `MACHINE_NAME`.

### 6. Verify the pool

Open:

```text
https://router.example.com/admin
```

Log in with `ADMIN_PASSWORD`. The new machine should appear online with CPU/memory metrics and available slots. Repeat the host setup for every additional AI server. The router will schedule users across all online machines using available capacity and current load.

## Connect multiple clients/users

Users do not install anything. Give them the main router URL:

```text
https://router.example.com
```

Each user then:

1. Opens the URL in a browser.
2. Clicks **Join Queue**.
3. Waits for an available machine slot.
4. Uses the embedded Open WebUI session.
5. Clicks **Done** when finished, or **Done & Requeue** to release the slot and join again.

A session ends when the user finishes, reaches the ask limit, is idle too long, remains disconnected beyond the reconnect grace period, is kicked by an admin, or the machine goes offline.

The application currently does not have named end-user accounts. Browser storage is used to distinguish queue clients. Anyone who can reach the router URL can join the queue, so expose it only to the intended network or put additional access control in front of it if needed.

## Admin console

Open `/admin` on the router URL. Operators can:

- inspect queue depth, active sessions, machine health, CPU/memory, and slot use
- change asks per session and idle timeout without restarting
- remove waiting users
- kick active sessions
- end sessions and requeue their users
- remove machines from the pool

Successful login creates a random bearer token that expires after 24 hours or when the API restarts. Repeated failed logins are rate-limited.

## Local development

Use this mode to develop or test the router on one machine. First install dependencies and generate the API client on any supported OS:

```bash
pnpm install
pnpm --filter "@workspace/api-spec" run codegen
```

On Linux or macOS, start the API in terminal 1:

```bash
PORT=8080 \
ADMIN_PASSWORD=dev \
SESSION_PROXY_URL_TEMPLATE='http://{sessionId}.lvh.me:8080' \
ROUTER_PUBLIC_ORIGIN='http://localhost:5173' \
pnpm --filter "@workspace/api-server" run dev
```

Then start the frontend in terminal 2:

```bash
PORT=5173 BASE_PATH=/ pnpm --filter "@workspace/llm-router" run dev
```

On Windows PowerShell, start the API in terminal 1:

```powershell
$env:PORT='8080'
$env:ADMIN_PASSWORD='dev'
$env:SESSION_PROXY_URL_TEMPLATE='http://{sessionId}.lvh.me:8080'
$env:ROUTER_PUBLIC_ORIGIN='http://localhost:5173'
pnpm --filter "@workspace/api-server" run dev
```

Then start the frontend in terminal 2:

```powershell
$env:PORT='5173'
$env:BASE_PATH='/'
pnpm --filter "@workspace/llm-router" run dev
```

Open `http://localhost:5173/`. Vite proxies `/api` to `127.0.0.1:8080`. `lvh.me` resolves subdomains to loopback, so development session URLs such as `http://<session-id>.lvh.me:8080` work without editing your hosts file.

Manual registration through `/host` is a development/trusted-network fallback. Production hosts should use the host agent.

## Persistence model

The router intentionally uses a small atomic JSON file rather than a database server:

- persisted: machine registrations, machine tokens, runtime settings
- not persisted: waiting queue, active sessions, live capacity

After restart, registered machines return offline and become online when their agents heartbeat. Users who were waiting or active must join again. This keeps deployment simple and avoids storing chat/session state in the router.

## Troubleshooting

| Problem | Things to check |
|---|---|
| Host appears offline | Is the agent running? Can it reach `ROUTER_URL`? Is `REGISTRATION_TOKEN` correct? Check agent logs and router logs. |
| User is assigned but the embedded chat does not load | Verify wildcard DNS, wildcard TLS certificate, `SESSION_PROXY_URL_TEMPLATE`, and exact `ROUTER_PUBLIC_ORIGIN`. |
| Browser console shows CORS errors | `ROUTER_PUBLIC_ORIGIN` must exactly match the URL users open, including scheme and port. |
| Directly opening the host agent returns 403 | This is expected. Only the router may connect using the per-machine token. |
| Windows/macOS host is unreachable | Check the desktop firewall, Docker Desktop status, Ollama app status, and whether port `3100` is reachable from the router. |
| `node` or `pnpm` is not recognized after installation | Close and reopen the terminal so the installer PATH changes are loaded; then run `node --version` and `pnpm --version`. |
| Admin login returns 429 | Too many failed attempts from that client IP. Wait for the rate-limit window or restart the API in a controlled environment. |
| Machine remains visible after retirement | Machine registrations are persistent. Remove it in `/admin` or deregister it with its machine token. |
| Sessions disappear after router restart | Expected. Queue entries and active sessions are ephemeral; only registrations/settings persist. |

## Project layout

```text
artifacts/
  api-server/        Express API, scheduler, WebSocket server, reverse proxy
  host-agent/        Dependency-free machine agent and secure upstream proxy
  llm-router/        React frontend (queue, host, admin pages)
lib/
  api-spec/          OpenAPI source + Orval config
  api-client-react/  Generated React Query hooks
  api-zod/           Generated Zod schemas
scripts/             Cross-platform install/build helpers
```

## Tech stack

- Backend: Node.js, Express, `ws`, esbuild
- Frontend: React, Vite, Tailwind, shadcn/ui, React Query
- API contract: OpenAPI 3 + Orval-generated hooks and Zod schemas
- State: in-memory runtime state plus atomic JSON persistence
- Model serving: Open WebUI and Ollama on contributor machines

## License

This project is licensed under the [MIT License](LICENSE). You may use, copy, modify, improve, publish, distribute, sublicense, and sell copies of the software, subject to the license conditions. Contributions and derivative improvements are welcome.
