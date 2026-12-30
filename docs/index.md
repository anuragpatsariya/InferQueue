# InferQueue troubleshooting

Use this page when installation, startup, host registration, Wi-Fi access, or inference fails. Commands assume a terminal open at the repository root. Replace example IP addresses, user names, ports, and model tags with your own values. For first-time setup, start with the [step-by-step installation guide](installation.md).

## First checks

Run these in order before changing configuration:

```sh
node --version
pnpm --version
docker version
docker compose version
ollama --version
ollama list
curl -fsS http://127.0.0.1:8080/api/admin/status
curl -fsS http://127.0.0.1:3001/health
```

Expected basics:

- Node.js is version 24 or newer.
- pnpm is version 11.25.0 or compatible with the README.
- Docker is running, not merely installed.
- Ollama is running and lists the models passed to `setup/configure.mjs`.
- The router status returns `{"configured":true}` once an admin password exists.
- The dedicated WebUI health check returns `{"status":true}`.

If the router has not started yet, its curl check will fail. Start it first with `node setup/router.mjs`.

## Installation and build problems

### `node --version` is older than 24

Install Node.js 24 LTS, close the terminal, open a new terminal, and check again. On Windows, a portable Node installation is also acceptable; do not replace a system Node installation used by other software unless you intend to.

### `pnpm` is not found

Install it after installing Node:

```sh
npm install --global pnpm@11.25.0
pnpm --version
```

If PowerShell blocks `.ps1` scripts, use `pnpm.cmd` or install through a shell/profile that exposes the npm global directory. Reopen the terminal after installation.

### `Cannot find module ... setup/host.mjs` or another setup file

The folder is an old copy or an incomplete ZIP extraction, not the current repository. Use a fresh clone or complete ZIP:

```sh
git clone https://github.com/anuragpatsariya/InferQueue.git
cd InferQueue
```

Do not copy `setup/private` from another computer into the fresh copy.

### Dependency or build scripts fail

Run commands from the repository root containing `pnpm-workspace.yaml`:

```sh
pnpm install --frozen-lockfile
pnpm run codegen
pnpm run build
node --test setup/configure.test.mjs setup/smoke.test.mjs
```

Keep the repository's esbuild-only dependency build-script approval. Do not broadly allow all dependency scripts.

## Docker, WebUI, and Ollama problems

### Docker commands cannot connect to the engine

Start Docker Desktop on Windows/macOS or the Docker service on Linux. Wait until this succeeds:

```sh
docker version
```

Docker Desktop can take a minute after sign-in or reboot.

### Port `3001` is already allocated

Another container or process is using the dedicated InferQueue WebUI port. Inspect before deleting anything:

```sh
docker ps -a
lsof -nP -iTCP:3001 -sTCP:LISTEN    # macOS/Linux
netstat -ano | findstr :3001         # Windows PowerShell
```

If the port belongs to a personal WebUI or another application, do not delete it. Either stop that service deliberately or adapt the InferQueue compose port consistently. If it belongs to an old InferQueue test container, remove only that known test container and recreate the dedicated one.

### WebUI container is running but port `3001` is refused

Check the active runtime binding:

```sh
docker inspect inferqueue-webui --format '{{.State.Status}} | {{json .NetworkSettings.Ports}}'
curl -v --max-time 5 http://127.0.0.1:3001/health
```

A broken state can show `"8080/tcp":[]` even though the container is running. Recreate the dedicated compose service:

```sh
docker compose -f setup/compose.yaml up -d --force-recreate --wait --wait-timeout 300
```

Then expect `"HostPort":"3001"` and `{"status":true}`.

### Docker cannot reach native Ollama

Start Ollama and verify `ollama list` on the host. On native Linux, keep the documented bridge running:

```sh
node setup/ollama-bridge.mjs
```

Do not expose Ollama port `11434` to the LAN. Windows and macOS should use Docker Desktop's host networking support.

### Models are missing or inaccessible

Use exact tags from `ollama list` when configuring WebUI:

```sh
node setup/configure.mjs llama3.1:8b deepseek-r1:8b
```

Download or copy only missing models. If models exist but are hidden, the WebUI administrator may need to grant user read access.

### Account activation is pending

Confirm the container uses the dedicated `setup/compose.yaml` environment, including `DEFAULT_USER_ROLE=user`. Existing pending accounts in an older or personal WebUI require approval by that WebUI owner. The InferQueue router admin password cannot approve WebUI accounts.

### Very high memory use or slow inference

One 8B model can consume most memory on a small machine. Close other applications, keep `MAX_SLOTS=1`, or use a smaller model. High memory use on a host can cause slow inference, disconnections, or Docker/Ollama failure even when registration initially succeeds.

## Router and admin problems

### Where is the admin password?

The guided router creates a random password on first startup. It is stored only on the router machine:

```sh
# macOS/Linux
cat setup/private/admin-password.txt
```

```powershell
# Windows PowerShell
Get-Content setup\private\admin-password.txt
```

There is no default shared password. Keep the file private.

### Router state or host registration appears stale

Host registrations and runtime settings are persisted, while active sessions are temporary. A host can appear online briefly after shutdown until its heartbeat expires. Restart the host agent rather than deleting state. Do not edit token-bearing JSON files by hand.

### `No active session for this client` after release

This normally means the session already ended because the browser disconnected, the idle/disconnect expiry fired, the ask limit completed, or a test script exited. It is only a concern if users are disconnected during normal active use.

## Local browser and session-host problems

### Browser says a `lvh.me` session address cannot be found

Older versions used public wildcard DNS through `lvh.me`, which some browsers or secure-DNS resolvers fail to resolve. Update to current `main`; current versions use `.localhost` for local sessions. Then pull, rebuild, and restart the router and UI:

```sh
git pull --ff-only
pnpm --filter "@workspace/api-server" run build
pnpm --filter "@workspace/llm-router" run build
```

Restart the router, UI, host agent, and Wi-Fi gateway. Local session URLs should now look like `http://<uuid>.localhost:8080`.

### `localhost:5173` works but `127.0.0.1:5173` does not

The Vite development server may bind IPv6 loopback only. Use `http://localhost:5173/` rather than `http://127.0.0.1:5173/`, or adjust the Vite host binding deliberately.

### The queue opens, but the assigned chat iframe is blank or DNS fails

Confirm whether the session URL uses `.localhost` or `sslip.io`:

- On the router computer, `.localhost` should resolve to the router itself in a modern browser.
- On phones and other computers, `.localhost` would incorrectly mean the client device itself. Use the Wi-Fi gateway URL so session names become `<uuid>.<router-ip>.sslip.io`.
- `sslip.io` requires working public DNS unless you provide local wildcard DNS for `*.<router-ip>.sslip.io` on the trusted network.
- Router DNS filtering, VPN DNS, secure DNS, or wireless client isolation can break wildcard resolution.

## Wi-Fi and phone access problems

### Phone cannot open the queue

Confirm all of these:

1. Phone and PC are on the same non-guest Wi-Fi network.
2. The PC is awake.
3. `node wifi.mjs <pc-wifi-ip>` is running with the PC's current IPv4 address.
4. The URL uses that same current address, for example `http://192.168.1.25:5173/`.
5. No VPN or private relay is moving the phone browser to another network.

### PC Wi-Fi address changed

DHCP can assign a new address after reboot or reconnecting. Find the current address and restart the gateway:

```sh
node wifi.mjs <new-pc-wifi-ip>
```

Use the new printed URL. Old phone bookmarks or QR codes will not update themselves.

### Other devices cannot ping or connect to Windows

Windows may classify the network as Public and block device-to-device traffic. On a trusted home network, mark Wi-Fi private in administrator PowerShell:

```powershell
Set-NetConnectionProfile -InterfaceAlias Wi-Fi -NetworkCategory Private
```

If access is still blocked, allow inbound TCP port `5173` for Node as described in the README. Do this only on trusted networks.

### The phone joins but the session host does not resolve

The phone must resolve wildcard `sslip.io` names. Test in a browser or DNS tool using an address like:

```text
test.<pc-wifi-ip>.sslip.io
```

If it does not resolve to the PC address, check router DNS filtering, private relay, VPN, guest/client isolation, or provide local wildcard DNS on the trusted network.

## Mac host and SSH tunnel problems

### `ssh: connect to host <mac-ip> port 22: Connection timed out`

This means SSH traffic is not reaching the Mac. Check in order:

1. The Mac is awake and connected to the same non-guest Wi-Fi.
2. The IP is current:

   ```sh
   ipconfig getifaddr en0
   ```

3. Remote Login is enabled: System Settings → General → Sharing → Remote Login.
4. macOS firewall or stealth settings are not blocking the local network.
5. Neither computer is using a VPN or guest network.
6. The router does not have wireless client isolation enabled.

### Mac test: `nc: connectx to 127.0.0.1 port 22 failed: Connection refused`

Remote Login/SSH is not running on the Mac. Enable Remote Login, then verify locally:

```sh
nc -vz 127.0.0.1 22
```

Expected:

```text
Connection to 127.0.0.1 port 22 [tcp/ssh] succeeded!
```

### Mac cannot ping the Windows PC

The Windows network may be Public. Mark the trusted home Wi-Fi network Private as shown above. If ping still fails but SSH works, ping itself may simply be firewall-blocked; SSH reachability is the important test.

### Tunnel starts, but Mac gets `curl: (52) Empty reply from server` on port `18080`

The SSH tunnel exists, but the router on the Windows PC is stopped or not answering on port `8080`. On the PC check:

```sh
curl -fsS http://127.0.0.1:8080/api/admin/status
```

Restart `node setup/router.mjs` if needed, then retry on the Mac:

```sh
curl -fsS http://127.0.0.1:18080/api/admin/status
```

Expected: `{"configured":true}`.

### SSH tunnel disappears or the Mac drops out of the pool

The tunnel command must remain open. Restart it if the terminal closed, the PC slept, the network changed, or the remote SSH server restarted:

```powershell
ssh -N -o HostKeyAlgorithms=ssh-ed25519 -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:3102:127.0.0.1:3102 -R 127.0.0.1:18080:127.0.0.1:8080 macuser@<mac-ip>
```

After the tunnel is up, verify the Mac can reach the router through `18080`, then restart `node setup/host.mjs tunnel` if the agent is not running. For regular use, consider a proper service manager or keepalive tool rather than a manually open terminal.

## Queue behavior that is normal

- With two one-slot hosts, two users can chat concurrently and a third user waits.
- The scheduler assigns capacity, not a requested model. Install the same models on every host for consistent behavior.
- `MAX_SLOTS` greater than one permits more users per host but increases memory pressure.
- Clicking Done releases a slot; disconnecting or idling eventually releases it through expiry.
- Hosts may remain listed online briefly after shutdown until heartbeat expiry.

## Recovery checklist

If the system is in an unknown state, use this order:

1. Start Docker and Ollama on every host.
2. On each host, verify WebUI:

   ```sh
   curl -fsS http://127.0.0.1:3001/health
   ```

3. Start the router:

   ```sh
   node setup/router.mjs
   ```

4. Start the browser UI:

   ```sh
   pnpm --filter "@workspace/llm-router" run dev
   ```

5. Start the local host agent if this computer contributes models:

   ```sh
   node setup/host.mjs local
   ```

6. Start the Wi-Fi gateway with the current router IP:

   ```sh
   node wifi.mjs <router-wifi-ip>
   ```

7. Reconnect remote host SSH tunnels, then start their agents:

   ```sh
   node setup/host.mjs tunnel
   ```

8. In the admin console, confirm every machine is online and idle before testing.
9. Join with two separate browsers/devices and verify each receives a different machine.
10. Click Done and confirm the slots return to zero active users.

## Private files and safety

Never commit or share these files:

- `setup/private/admin-password.txt`
- `setup/private/local.json`
- `setup/private/tunnel.json`
- `artifacts/api-server/.llm-router-state.json`
- TLS private keys or registration tokens

Keep ports `8080`, `3001`, `3100`, `3102`, and `11434` on loopback or trusted networks. Do not expose them directly to the Internet. Use the production HTTPS architecture for untrusted networks.
