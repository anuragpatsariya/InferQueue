# InferQueue

Share local Ollama machines through one browser queue. Each machine serves its own models and keeps its own WebUI data. One slot on each machine normally allows one concurrent user per machine. A single request runs on one host.

Validation so far used two physical host machines because only two were available for real testing. The design is not limited to two: each additional correctly registered host contributes capacity, so N one-slot machines can serve N concurrent users while additional users wait in the queue. Additional remote hosts need distinct reachable host-agent URLs or tunnel ports, and larger pools should be load-tested on the actual hardware.

**Start here** for Windows, macOS, or Linux. All commands run from the extracted repository root unless a step says otherwise. On Windows use PowerShell. On macOS or Linux use Terminal. Run each command separately and stop on errors.

| Goal                             | Steps                                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Use a queue someone already runs | Open the supplied URL, choose **Join Queue**, then **Done** when finished. No installation.                                           |
| Run everything on one PC         | [Build](#build-the-router), [start](#start-the-router), [prepare a host](#prepare-an-ai-host), then [test](#test-the-pool).           |
| Let phones join                  | Complete the PC setup, then [enable Wi-Fi](#same-wi-fi-clients).                                                                      |
| Add a MacBook                    | [Prepare a host](#prepare-an-ai-host) on the Mac, then [connect via SSH](#add-a-macbook-over-ssh). No second router or pnpm required. |
| Install without live downloads   | [Prepare offline media](#offline-installation).                                                                                       |
| Expose a production service      | Read [production requirements](#production-router-machine) and [HTTPS deployment](#production-router-setup).                          |

The normal first install downloads software, packages, a container image and model weights. The repository includes the instructions and setup scripts. It does not bundle those downloads. The local examples assume trusted computers and a trusted home network.

For a complete Windows/macOS walkthrough with expected outputs, use the [step-by-step installation guide](docs/installation.md). If anything fails, use the [detailed troubleshooting guide](docs/index.md).

## Build the router

Installers if needed: [Node.js](https://nodejs.org/en/download), [Docker Desktop](https://www.docker.com/products/docker-desktop/) on Windows/macOS or [Docker Engine](https://docs.docker.com/engine/install/) on Linux, and [Ollama](https://ollama.com/download). Choose x64 for most Windows PCs or ARM64 for Apple Silicon.

1. Install Node.js 24 LTS for your OS and CPU using the installer. On Windows choose the option to add Node to PATH. Reopen the terminal. Install pnpm once with the commands below. If global npm installs require administrator rights, use an account with a writable npm prefix. On Windows substitute npm.cmd and pnpm.cmd if PowerShell blocks .ps1 scripts. Git Bash and a Unix shell are unnecessary.
2. Extract the repository ZIP to a writable folder and open the folder containing package.json, or use the optional Git commands below. Use a short path on Windows.
3. Run the build. The lockfile pins packages. Only esbuild is approved for dependency build scripts.

```sh
# Skip these two lines if you already extracted the source
git clone https://github.com/anuragpatsariya/InferQueue.git
cd InferQueue

node --version
npm install --global pnpm@11.25.0
pnpm --version
pnpm install --frozen-lockfile
pnpm run codegen
pnpm run build
node --test setup/configure.test.mjs setup/smoke.test.mjs
```

Expect artifacts/api-server/dist/index.mjs and artifacts/llm-router/dist/public/index.html. The tests use temporary ports and a mock chat service. They need no Docker, models or administrator credentials.

## Start the router

Use two terminals in the project root. Keep both running.

**Terminal 1** runs the local API on 127.0.0.1 port 8080.

```sh
node setup/router.mjs
```

On first use this generates setup/private/admin-password.txt unless ADMIN_PASSWORD is already set. Keep the file private. Router registrations and settings live in artifacts/api-server/.llm-router-state.json. The local launcher always selects development mode. It is for loopback use only.

**Terminal 2** runs the local browser UI.

```sh
pnpm --filter "@workspace/llm-router" run dev
```

Open [the queue](http://localhost:5173/) and [the admin console](http://localhost:5173/admin). Enter the password from the file. The queue will wait until at least one host is online. Local session names look like a random UUID followed by .localhost on port 8080. Modern browsers resolve those names to loopback without public DNS.

## Prepare an AI host

Do this on every new host, including the router PC if it will serve models. A host-only machine needs the project files, Node.js 24, Docker with Compose v2 and native Ollama. It does not need a build. Copy a clean source ZIP, never a running installation with credentials.

**Existing installations** — keep your existing agent, credentials, Compose project and storage. The following recipe is for a new isolated host. If 3001, 3100 or 3102 is already occupied, identify the service before proceeding. Do not run this bootstrap against an existing personal WebUI. If you already configured a host with another launcher, keep its existing credentials and do not launch two agents for the same slot.

1. Install and start Docker Desktop or Docker Engine. On Windows choose Linux containers and the WSL 2 backend, completing any requested reboot. On Apple Silicon install the ARM64 versions and run Ollama directly on macOS. Install and open Ollama. If running headless, start ollama serve once in a separate terminal. Keep the default loopback binding.
2. Confirm both tools work. The example uses about 10 GB for model downloads plus space for Docker and working memory. For a lighter installation skip DeepSeek and pass only llama3.1:8b to the configure command. Reuse models already listed by Ollama.

```sh
docker version
docker compose version
ollama --version
ollama list
ollama pull llama3.1:8b
ollama pull deepseek-r1:8b
ollama run llama3.1:8b "What is 19 plus 24?"
ollama ps
```

**Native Linux only:** Docker Engine containers cannot reach an Ollama server bound only to 127.0.0.1. Keep the tested Ollama service unchanged. In a separate terminal, start this small bridge and leave it running. It listens only on the private Docker bridge gateway, forwards to loopback Ollama, and accepts only the current IP address of the dedicated inferqueue-webui container.

```sh
node setup/ollama-bridge.mjs
```

Do not reconfigure Ollama to use 0.0.0.0 or a LAN address. Windows and macOS Docker Desktop users do not need this bridge.

3. Start the dedicated container. It binds to 127.0.0.1 port 3001, talks to native Ollama through host.docker.internal and stores its data in inferqueue-host_webui. The Compose file maps that name to the Docker host gateway on native Linux. Wait until the container is healthy. Do not open the WebUI or connect guests before completing the next step.

```sh
docker compose -f setup/compose.yaml up -d --wait --wait-timeout 300
docker compose -f setup/compose.yaml ps
docker exec inferqueue-webui python -c "import urllib.request; print(urllib.request.urlopen('http://host.docker.internal:11434/api/tags').read())"
```

4. Bootstrap the first administrator and check standard-user access. List exactly the model IDs you want to share, including tags.

```sh
node setup/configure.mjs llama3.1:8b deepseek-r1:8b
```

Expect **Guest access verified** and both IDs. The script uses trusted headers, saves a random owner identity in setup/private/owner.txt, creates missing model entries with user read access and checks a separate guest. It leaves existing model permissions intact. The owner identity belongs to the host, separate from the router password. Port 3001 trusts local requests, so only use this layout on a computer with trusted local users. Never forward that port to the LAN.

5. For a host on the router computer start a third terminal and leave this running. For a remote Mac skip this command and use the SSH section instead.

```sh
node setup/host.mjs local
```

It waits for WebUI and router health, checks guest access again, then runs artifacts/host-agent/host-agent.mjs. The agent defaults to the computer name and one slot. Set MACHINE_NAME or MAX_SLOTS before first registration to override. The local agent listens on 127.0.0.1 port 3100. The agent stores its machine token in setup/private/local.json. No manual Host page entry is needed.

## Same Wi-Fi clients

On the router run ipconfig in PowerShell or ipconfig getifaddr en0 in macOS Terminal. Find the active Wi-Fi IPv4 address. Replace the example address everywhere below. Start a separate terminal after the build.

```sh
node wifi.mjs 192.168.1.25
```

Open the printed URL on the phone, for example http://192.168.1.25:5173/ . Keep the PC awake and the phone on the same non-guest Wi-Fi. The gateway serves the built frontend and forwards queue requests, WebSockets and individual session subdomains to the loopback API. Rebuild after UI changes. The phone must resolve names like test.192.168.1.25.sslip.io to the PC address. DNS filtering or wireless client isolation can prevent this. Restart the gateway with the new address after a DHCP change.

The gateway accepts clients on the selected IPv4 subnet. Anyone there can join. HTTP traffic is unencrypted. Keep it on trusted networks. Do not forward ports on your home router. Use localhost for administration and host registration. Keep 8080, 3100, 3102, 3001 and 11434 private.

If Windows blocks access, confirm the home Wi-Fi is trusted and marked Private in Settings → Network & internet → Wi-Fi → connected network. Run this optional command in administrator PowerShell with the actual IP. Skip it if the app is already allowed.

```powershell
New-NetFirewallRule -DisplayName "InferQueue WiFi" -Direction Inbound -Action Allow -Profile Private -Protocol TCP -LocalAddress 192.168.1.25 -LocalPort 5173 -RemoteAddress LocalSubnet -Program (Get-Command node.exe).Source
```

To undo just this rule use Remove-NetFirewallRule -DisplayName "InferQueue WiFi". On macOS allow incoming connections for Node on the trusted network if prompted.

## Add a MacBook over SSH

Prepare the Mac host through guest verification above. Keep Windows running. Both machines must trust each other. Mac applications can reach the router API through this tunnel. Use production HTTPS for untrusted hosts.

1. On the Mac open System Settings → General → Sharing → Remote Login. Allow only your own account and leave full disk access off. Run these commands and note the username, address and host fingerprint. If en0 has no address, check Wi-Fi network details.

```sh
whoami
ipconfig getifaddr en0
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

2. On Windows, verify ssh.exe is installed with Get-Command ssh.exe. If missing, install OpenSSH Client in Windows Optional Features. Replace macuser and the example Mac IP in the following command. Compare the ED25519 fingerprint with the Mac before accepting. Enter the Mac password only in the SSH prompt. Leave the blank terminal open.

```powershell
ssh -N -o HostKeyAlgorithms=ssh-ed25519 -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:3102:127.0.0.1:3102 -R 127.0.0.1:18080:127.0.0.1:8080 macuser@192.168.1.26
```

3. On the Mac, run these commands from the repository. Expect configured true before starting the agent.

```sh
curl -fsS http://127.0.0.1:18080/api/admin/status
node setup/host.mjs tunnel
```

The Mac registers via port 18080 and advertises http://127.0.0.1:3102 to the Windows router through SSH. Its state lives in setup/private/tunnel.json. This is a loopback development exception to the production HTTPS setup. If the router uses MACHINE_REG_TOKEN, supply the same secret as REGISTRATION_TOKEN to each new agent via a private environment. Keep both machines awake. Additional Macs require distinct Windows forwarding ports and matching PUBLIC_URL values.

## Test the pool

1. Check localhost:5173/admin on the router. Each machine should show online with one slot.
2. Join from two browsers with separate storage. With two hosts, each should receive a different machine. A third client waits.
3. Select a shared model and ask “What is 6 times 7?” in temporary chat. Look for 42 and an incremented ask counter. On the assigned host, ollama ps shows the loaded model.
4. Click **Done**. The waiting client should take the free slot. **Done & Requeue** returns the current user to the queue. The scheduler chooses capacity, not models. Share the same models on both hosts for a consistent menu.

## Stop and restart

Stop agents first with Ctrl+C, then SSH, gateway, UI and API in their respective terminals. On each host run docker compose -f setup/compose.yaml stop. Keep all state files and volumes. Never use down -v to stop a host whose history you want to keep.

After reboot start Ollama and Docker Desktop or Docker Engine. On native Linux also restart node setup/ollama-bridge.mjs. Run the Compose up command again, start both router terminals and the optional Wi-Fi gateway, reconnect SSH, then run each host command. No background startup services are installed. The last registered agent may appear online briefly after shutdown. Use docker compose -f setup/compose.yaml logs --tail 50 for diagnostics.

## Offline installation

No online tutorial is required. For disconnected use, prepare the following on a connected computer with the same OS, CPU architecture and versions as each target. Docker and Ollama must be installed, initialized and tested before disconnecting. Some OS prerequisites or first-run sign-ins require connectivity. Keep installers and model licenses with your private media.

1. Copy a clean source tree. Install Node 24 and pnpm 11.25.0 in advance. For a router, prepare a portable dependency store in a fresh checkout and test it before transfer.

```sh
pnpm install --frozen-lockfile --store-dir ./offline-store
pnpm install --offline --frozen-lockfile --store-dir ./offline-store
```

2. On a matching host save the container image and pull the desired models.

```sh
docker pull ghcr.io/open-webui/open-webui:v0.9.5
docker image save -o webui.tar ghcr.io/open-webui/open-webui:v0.9.5
ollama pull llama3.1:8b
ollama pull deepseek-r1:8b
```

3. Quit Ollama before copying the complete models folder including blobs and manifests. The native default is ~/.ollama/models on macOS or %USERPROFILE%\.ollama\models on Windows. Use the configured OLLAMA_MODELS directory if set. Transfer to an empty model directory on the target, preserving its existing data separately. Restart Ollama and verify with ollama list. Do not copy private agent state, WebUI data or node_modules.
4. On the offline router copy offline-store beside package.json. Run the offline install command above, codegen, build and smoke test. On each host import the image and use the following Compose command instead of the normal pull.

```sh
docker image load -i webui.tar
docker compose -f setup/compose.yaml up -d --pull never --wait --wait-timeout 300
```

5. For a disconnected single computer use a browser supporting wildcard localhost. The guided `setup/router.mjs` launcher already uses `http://{sessionId}.localhost:8080`, so local sessions do not need public DNS. For offline Wi-Fi, supply local wildcard DNS for `*.<router-ip>.sslip.io` to the router address because phones cannot use the router's `.localhost` names. The public sslip service requires connectivity without that override.

## Common installation problems

The quick table below covers frequent failures. For exact diagnostic commands and recovery steps, use the [detailed troubleshooting guide](docs/index.md).

| Symptom                                        | Action                                                                                                                                                                                                                            |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pnpm missing or esbuild blocked                | Reopen the terminal, verify Node 24 and pnpm 11.25.0, and run from the root containing pnpm-workspace.yaml. Keep the esbuild-only allowlist.                                                                                      |
| Docker cannot reach Ollama                     | Start native Ollama, check ollama list and rerun the container tags check. On native Linux keep node setup/ollama-bridge.mjs running; on Windows/macOS verify Docker Desktop networking. Do not bind or publish 11434 to the LAN. |
| Account activation pending                     | Confirm this is the dedicated WebUI with DEFAULT_USER_ROLE=user. Existing pending users require approval by the WebUI owner. The router admin password cannot approve them.                                                       |
| Expected first administrator or missing models | Confirm the correct volume and restore its original owner file. Match exact model tags from ollama list. Existing restricted models require the WebUI administrator to grant user read access. Do not reset a personal database.  |
| SSH disconnected                               | Check the Mac address, sleep state and Remote Login. Reopen the tunnel, check the status endpoint, then restart the agent if necessary.                                                                                           |
| Session blank on phone                         | Check DNS as described above. Check the frontend was rebuilt and the API is on 8080. The local admin page remains on localhost.                                                                                                   |

---

# Architecture and production reference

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

| Role            | What they install                                                           | Purpose                                                                       |
| --------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Router operator | Node.js, pnpm, this repository, reverse proxy such as nginx                 | Runs the central queue, admin console, and session proxy. No GPU is required. |
| AI host owner   | Ollama, Open WebUI, Docker or equivalent runtime, Node.js, `host-agent.mjs` | Contributes one computer's model capacity to the shared pool.                 |
| End user/client | Nothing                                                                     | Opens the router URL in a modern browser and joins the queue.                 |
| Admin           | Nothing beyond browser access                                               | Opens `/admin` on the router URL and enters the admin password.               |

## How the pieces connect

```
Many users' browsers ─► https://router.example.com ─► central LLM Router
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

### Production router machine

- Windows, macOS, or Linux supported by Node.js
- Node.js 24 LTS
- pnpm 11.25.0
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
- Docker Desktop on Windows/macOS, or Docker Engine on Linux, if using the documented container example
- Node.js 24 LTS for the host agent
- Network connectivity from the router to the host agent's public URL
- Enough free memory/VRAM for the models and the number of slots you advertise

#### AI host memory and GPU sizing

A GPU is optional but strongly recommended. CPU-only inference works for small models but is much slower, especially with several simultaneous users.

| Model size | Minimum available memory |                                         Recommended host memory | Approximate model download |
| ---------- | -----------------------: | --------------------------------------------------------------: | -------------------------: |
| 1B-3B      |            4 GB RAM/VRAM |                                                        8 GB RAM |                     1-2 GB |
| 7B-9B      |            8 GB RAM/VRAM |                                                       16 GB RAM |                     4-6 GB |
| 13B-14B    |           16 GB RAM/VRAM |                                                       32 GB RAM |                    8-10 GB |
| 33B-34B    |           32 GB RAM/VRAM |                                                       64 GB RAM |                about 20 GB |
| 70B        |     about 42 GB RAM/VRAM | 64+ GB RAM; full GPU use requires more VRAM than the model file |                about 40 GB |

These are practical planning values, not exact guarantees: quantization, context length, operating-system use, and concurrent requests change memory consumption. Leave extra room for Open WebUI, Docker, the operating system, and future model downloads. `MAX_SLOTS=1` is the safe initial setting because concurrent chat requests require additional memory and compute. Increase slots only after load-testing the exact model on that machine.

GPU support depends on the operating system and driver:

- **NVIDIA:** Ollama supports NVIDIA GPUs with compute capability 5.0 or newer. Current drivers are required; see Ollama's [hardware support matrix](https://docs.ollama.com/gpu).
- **AMD:** supported Radeon cards can use ROCm or Vulkan depending on the operating system and driver; see the same hardware matrix.
- **Apple Silicon:** M-series Macs use unified memory for GPU acceleration. Intel Macs are CPU-only and are not recommended for shared inference.
- **No GPU:** use small quantized models and expect slower responses.

Use `ollama ps` while a model is loaded to verify whether inference is using `GPU`, `CPU`, or a mixture. A model can be partially offloaded between system memory and VRAM, but full GPU residency is normally fastest.

### Clients

- A modern browser with JavaScript enabled
- No installation, GPU, account creation, or local model setup

## Production router setup

Build from the root using the build instructions above. Skip the development launcher and Wi-Fi gateway. The examples below use a Linux deployment account and nginx.

### 1. Create DNS names

Create DNS records pointing to the router machine or its reverse proxy:

```text
router.example.com          → router server IP
*.sessions.example.com      → router server IP
```

The wildcard record is required because every active session receives a unique hostname. Production TLS normally requires a wildcard certificate for `*.sessions.example.com` plus a certificate for the main router name. Certificate authorities usually require DNS validation for wildcard certificates.

### 2. Choose secrets

Generate strong values; do not reuse these examples:

```bash
openssl rand -hex 32   # use for MACHINE_REG_TOKEN
openssl rand -hex 32   # use for ADMIN_PASSWORD or choose a strong password manager value
```

Every AI host owner needs the same `MACHINE_REG_TOKEN` once, during host registration. The per-machine token shown after registration is different and must be saved by the host owner if using manual registration.

### 3. Configure the API server

Create an environment file such as `/etc/llm-router.env`:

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

`ROUTER_PUBLIC_ORIGIN` must exactly match the browser origin users open, including `https://` and without a trailing slash.

When `NODE_ENV=production`, the server refuses to start if required security configuration is missing or if insecure HTTP machine registration/upstream certificate bypasses are enabled.

#### API environment variables

| Variable                         |     Required | Description                                                                                                |
| -------------------------------- | -----------: | ---------------------------------------------------------------------------------------------------------- |
| `PORT`                           |          yes | API/proxy listen port, usually `8080`.                                                                     |
| `ADMIN_PASSWORD`                 |          yes | Password for `/admin`.                                                                                     |
| `MACHINE_REG_TOKEN`              |   production | Shared secret required when hosts register.                                                                |
| `SESSION_PROXY_URL_TEMPLATE`     |   production | Session URL template containing `{sessionId}`, such as `https://{sessionId}.sessions.example.com`.         |
| `ROUTER_PUBLIC_ORIGIN`           |   production | Main UI origin, such as `https://router.example.com`.                                                      |
| `ROUTER_STATE_FILE`              |           no | JSON state path. Default: `.llm-router-state.json` in the server working directory.                        |
| `LISTEN_HOST`                    |           no | Optional API bind address. Development defaults to `127.0.0.1`; production default remains all interfaces. |
| `TLS_CERT_FILE` / `TLS_KEY_FILE` |   direct TLS | PEM certificate/key when the API terminates TLS itself. Omit both when nginx terminates TLS.               |
| `PROXY_TLS_CA_FILE`              |   private CA | PEM CA bundle used to trust HTTPS host agents signed by an internal/private CA.                            |
| `TRUST_PROXY`                    | behind proxy | Express trust-proxy value, normally `1` when nginx is the only public entrypoint.                          |
| `PROXY_TLS_INSECURE`             |           no | Development-only escape hatch for self-signed upstream HTTPS. Forbidden in production.                     |
| `ALLOW_INSECURE_MACHINE_HTTP`    |           no | Development/trusted-network escape hatch for non-loopback HTTP machine URLs. Forbidden in production.      |
| `LOG_LEVEL`                      |           no | `debug`, `info`, `warn`, or `error`.                                                                       |

If the API terminates TLS directly instead of using nginx, also configure:

```bash
TLS_CERT_FILE=/path/to/fullchain.pem
TLS_KEY_FILE=/path/to/privkey.pem
```

Do not set `TRUST_PROXY` in direct-TLS mode; the API ignores it there so clients cannot spoof rate-limiting addresses.

### 4. Start the API server

```bash
cd /path/to/InferQueue/artifacts/api-server
node --env-file=/etc/llm-router.env --enable-source-maps dist/index.mjs
```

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

Copy the static build output to the web server machine:

```bash
sudo mkdir -p /var/www/llm-router
sudo cp -r artifacts/llm-router/dist/public/* /var/www/llm-router/
```

### 6. Configure nginx

The primary hostname serves the static frontend and `/api/*`. The wildcard session hostname forwards everything to the API while preserving the unique session hostname.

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

There is no built-in two-machine limit. Repeat this section on every computer that will contribute AI capacity. The two-machine examples reflect the hardware available for validation, not an architectural maximum.

### 1. Install and verify Ollama

Install Ollama using the instructions for that machine, pull at least one model, and verify inference works locally before involving the router:

```bash
ollama pull llama3.1
ollama run llama3.1 "Say hello in one sentence."
```

Use any Ollama model suitable for the machine. Model download size, memory use, and speed depend on the host hardware.

### 2. Prepare Open WebUI

On each host, follow [Prepare an AI host](#prepare-an-ai-host) through guest verification.

Use a dedicated WebUI with trusted headers and keep its port private. For the supplied Compose file set OPEN_WEBUI_URL to http://127.0.0.1:3001. Before exposing a production service, review the pinned version, update and retest on staging, and restrict machine access to trusted operators. Do not run the local or tunnel launcher in this HTTPS deployment.

### 3. Copy the host agent to the AI machine

Copy this one file from the repository:

```text
artifacts/host-agent/host-agent.mjs
```

It has no npm dependencies; it only requires Node.js 20+.

### 4. Expose only the host agent

The router must be able to reach the host agent at an HTTPS URL. You can do that with a direct public hostname/certificate or with a tunnel/reverse proxy. The public URL must forward to the host agent port, normally `3100`, and must support WebSockets.

For direct TLS:

```bash
export PUBLIC_URL='https://host-agent-1.example.net'
export TLS_CERT_FILE=/path/to/host-agent-fullchain.pem
export TLS_KEY_FILE=/path/to/host-agent-privkey.pem
```

If you use an internal/private certificate authority, install or reference that CA on the router:

```bash
# Router environment
PROXY_TLS_CA_FILE=/path/to/internal-ca.pem
```

For a tunnel or reverse proxy, point the public HTTPS hostname at the agent's local `3100` port. Do not point it at Open WebUI; the supplied dedicated host uses port `3001`.

### 5. Start and register the host agent

```bash
export ROUTER_URL='https://router.example.com'
export REGISTRATION_TOKEN='same-machine-reg-token-configured-on-router'
export PUBLIC_URL='https://host-agent-1.example.net'
export OPEN_WEBUI_URL='http://127.0.0.1:3001'
export MACHINE_NAME='RTX-4090-Living-Room'
export MAX_SLOTS=1
export LISTEN_PORT=3100
node host-agent.mjs
```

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

## Persistence model

The router intentionally uses a small atomic JSON file rather than a database server:

- persisted: machine registrations, machine tokens, runtime settings
- not persisted: waiting queue, active sessions, live capacity

After restart, registered machines return offline and become online when their agents heartbeat. Users who were waiting or active must join again. This keeps deployment simple and avoids storing chat/session state in the router.

## Troubleshooting

| Problem                                              | Things to check                                                                                                              |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Host appears offline                                 | Is the agent running? Can it reach `ROUTER_URL`? Is `REGISTRATION_TOKEN` correct? Check agent logs and router logs.          |
| User is assigned but the embedded chat does not load | Verify wildcard DNS, wildcard TLS certificate, `SESSION_PROXY_URL_TEMPLATE`, and exact `ROUTER_PUBLIC_ORIGIN`.               |
| Browser console shows CORS errors                    | `ROUTER_PUBLIC_ORIGIN` must exactly match the URL users open, including scheme and port.                                     |
| Directly opening the host agent returns 403          | This is expected. Only the router may connect using the per-machine token.                                                   |
| Admin login returns 429                              | Too many failed attempts from that client IP. Wait for the rate-limit window or restart the API in a controlled environment. |
| Machine remains visible after retirement             | Machine registrations are persistent. Remove it in `/admin` or deregister it with its machine token.                         |
| Sessions disappear after router restart              | Expected. Queue entries and active sessions are ephemeral; only registrations/settings persist.                              |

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
```

## Tech stack

- Backend: Node.js, Express, `ws`, esbuild
- Frontend: React, Vite, Tailwind, shadcn/ui, React Query
- API contract: OpenAPI 3 + Orval-generated hooks and Zod schemas
- State: in-memory runtime state plus atomic JSON persistence
- Model serving: Open WebUI and Ollama on contributor machines

## License

This project is licensed under the [MIT License](LICENSE). You may use, copy, modify, improve, publish, distribute, sublicense, and sell copies of the software, subject to the license conditions. Contributions and derivative improvements are welcome.
