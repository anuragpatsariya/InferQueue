# InferQueue installation guide for Windows and macOS

This is a complete first-time installation guide for a trusted home or office network. It covers:

- one Windows PC acting as the router and, optionally, as an AI host
- one macOS computer joining the pool as an additional AI host
- phones and other computers joining from the same Wi-Fi network

Read the role definitions before starting. Most installation problems come from running a command on the wrong machine.

| Role | Meaning | Needs |
| --- | --- | --- |
| Router computer | Runs the queue, admin console, and session proxy | Node.js 24, pnpm, this repository |
| AI host | Runs Ollama, Open WebUI, and the InferQueue host agent | Node.js 24, Docker, Ollama, this repository |
| End-user device | Joins the queue from a browser | No installation |

The examples use a Windows PC as the router and first AI host, then add a Mac as a second AI host. The Windows and macOS roles can be reversed if the Mac is the router, but the SSH tunnel examples assume the router is on Windows.

Use PowerShell on Windows and Terminal on macOS. Unless a step says otherwise, run commands from the InferQueue project folder.

## 1. Download the GitHub repository

Choose either the ZIP method or Git method.

### Option A: Download ZIP

1. Open <https://github.com/anuragpatsariya/InferQueue>.
2. Select **Code → Download ZIP**.
3. Extract the ZIP to a short writable path.
4. Rename the extracted folder to `InferQueue` if it has another name.

Suggested locations:

- Windows: `C:\Users\<you>\InferQueue`
- macOS: `/Users/<you>/InferQueue`

### Option B: Clone with Git

```sh
git clone https://github.com/anuragpatsariya/InferQueue.git
cd InferQueue
```

Expected result: the folder contains at least these entries:

```text
README.md
package.json
pnpm-workspace.yaml
artifacts/
setup/
wifi.mjs
```

Check this on Windows:

```powershell
dir
```

Check this on macOS:

```sh
ls
```

If `setup/host.mjs` or `wifi.mjs` is missing, the copy is old or incomplete. Download or clone the repository again.

## 2. Install required software

### On Windows

Install these applications:

1. **Node.js 24 LTS** — <https://nodejs.org/en/download>
2. **Docker Desktop** using Linux containers and the WSL 2 backend — <https://www.docker.com/products/docker-desktop/>
3. **Ollama for Windows** — <https://ollama.com/download>
4. **OpenSSH Client** — usually included in Windows; if missing, install it through Settings → Optional Features
5. **Git for Windows** — optional, only needed for the Git download method

After installing Node, close and reopen PowerShell. Then check:

```powershell
node --version
npm --version
docker version
docker compose version
ollama --version
ssh -V
```

Expected results:

```text
node --version       -> v24.x.x
docker version       -> shows both Client and Server
docker compose       -> shows a version such as v2.x
ollama --version     -> shows the installed Ollama version
ssh -V               -> shows OpenSSH_for_Windows_x.x
```

If `docker version` shows only the client or says it cannot connect, open Docker Desktop and wait until it finishes starting.

### On macOS

Install these applications:

1. **Node.js 24 LTS** — <https://nodejs.org/en/download>
2. **Docker Desktop for Mac** — choose Apple Silicon for M-series Macs or Intel for Intel Macs: <https://www.docker.com/products/docker-desktop/>
3. **Ollama for macOS** — <https://ollama.com/download>
4. **Git** — optional, normally already available or installed through Xcode Command Line Tools

Open Docker Desktop and Ollama once so they finish their first-run setup. Then check:

```sh
node --version
docker version
docker compose version
ollama --version
ssh -V
```

Expected results are the same as on Windows: Node `v24.x.x`, Docker client and server visible, Compose v2 available, Ollama available, and SSH available.

### Install pnpm on the router computer

Only the router computer needs pnpm because it builds the frontend and backend. On Windows use PowerShell; on macOS use Terminal:

```sh
npm install --global pnpm@11.25.0
pnpm --version
```

Expected result:

```text
11.25.0
```

If pnpm is not found afterward, close and reopen the terminal. If PowerShell blocks scripts, try `pnpm.cmd --version`. A host-only Mac does not need pnpm.

## 3. Go to the project folder

Open a terminal in the repository root.

Windows example:

```powershell
cd C:\Users\<you>\InferQueue
```

macOS example:

```sh
cd ~/InferQueue
```

Verify:

```sh
node --version
```

Expected:

```text
v24.x.x
```

Windows verification:

```powershell
dir package.json
dir setup
```

macOS verification:

```sh
ls package.json setup
```

Expected result: no “file not found” error.

## 4. Build the router on the router computer

Run these commands only on the router computer. If the same PC will also serve models, still run them here.

```sh
pnpm install --frozen-lockfile
pnpm run codegen
pnpm run build
node --test setup/configure.test.mjs setup/smoke.test.mjs
```

Expected important outputs:

```text
Done
✓ built
# pass 2
# fail 0
```

The exact number of lines and timings can differ. The important result is that the build completes and tests pass.

Expected generated files:

```text
artifacts/api-server/dist/index.mjs
artifacts/llm-router/dist/public/index.html
```

If this fails, stop here and use the [troubleshooting guide](index.md).

## 5. Start the router and browser UI

Use two terminals on the router computer. Both must remain open.

### Terminal 1: start the router API

```sh
node setup/router.mjs
```

Expected important output:

```text
Admin password file <path>/setup/private/admin-password.txt
Server listening
```

The first startup creates a random admin password. Do not share it.

Open the password file when needed:

Windows:

```powershell
Get-Content setup\private\admin-password.txt
```

macOS:

```sh
cat setup/private/admin-password.txt
```

### Terminal 2: start the browser UI

```sh
pnpm --filter "@workspace/llm-router" run dev
```

Expected important output:

```text
VITE ready
Local: http://localhost:5173/
```

Open:

```text
http://localhost:5173/
```

Expected result: the InferQueue page loads. No hosts are available yet, so joining may wait. This is normal.

The admin console is:

```text
http://localhost:5173/admin
```

Use the random password from `setup/private/admin-password.txt`.

## 6. Prepare each AI host

Do this on every computer that will serve AI models, including the router PC if it contributes models and the Mac if it joins the pool.

A host-only machine does not need to build the project. It only needs the repository files, Node.js 24, Docker, Compose, and Ollama.

### Start Ollama and Docker

1. Start Docker Desktop or Docker Engine.
2. Start Ollama.
3. Verify both:

```sh
docker version
ollama list
```

Expected results:

- `docker version` shows Client and Server.
- `ollama list` succeeds, even if it currently lists no models.

### Download or reuse models

The full example uses about 10 GB of model downloads:

```sh
ollama pull llama3.1:8b
ollama pull deepseek-r1:8b
```

Expected final output for each pull includes:

```text
success
```

For a lighter installation, use only one smaller model and pass only that model to the configure command.

Verify exact model tags:

```sh
ollama list
```

Expected example:

```text
NAME              ID              SIZE
deepseek-r1:8b    ...             5.2 GB
llama3.1:8b       ...             4.9 GB
```

### Start the dedicated Open WebUI container

From the InferQueue folder on the host:

```sh
docker compose -f setup/compose.yaml up -d --wait --wait-timeout 300
```

Expected important output:

```text
Container inferqueue-webui Healthy
```

Check health:

```sh
curl -fsS http://127.0.0.1:3001/health
```

Expected exact output:

```json
{"status":true}
```

### Configure guest access and models

Pass the exact model tags from `ollama list`:

```sh
node setup/configure.mjs llama3.1:8b deepseek-r1:8b
```

Expected output:

```text
Guest access verified [ 'llama3.1:8b', 'deepseek-r1:8b' ]
```

The model order or list can differ if you choose different models.

## 7. Register the Windows PC as a host

On the Windows router PC, open a third terminal in the InferQueue folder and run:

```powershell
node setup/host.mjs local
```

Expected important output:

```text
Guest access verified
restored machine registration
host agent proxy listening
```

The words may say `registered machine` instead of `restored machine registration` on the first run. Leave this terminal open.

Check the router admin console:

```text
http://localhost:5173/admin
```

Expected result: the Windows computer appears online with one slot.

## 8. Prepare the Mac for SSH access

Do this only if the Mac will join the pool through the documented SSH tunnel.

### Enable Remote Login on the Mac

On the Mac:

1. Open **System Settings → General → Sharing**.
2. Turn on **Remote Login**.
3. Allow your own macOS user account.

Then open Terminal on the Mac and run:

```sh
whoami
ipconfig getifaddr en0
nc -vz 127.0.0.1 22
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

Expected results:

```text
whoami                            -> your macOS username
ipconfig getifaddr en0            -> an address such as 192.168.1.26
nc                                -> Connection to 127.0.0.1 port 22 [tcp/ssh] succeeded!
ssh-keygen                        -> the Mac's SHA256 SSH host fingerprint
```

If `nc` says `Connection refused`, Remote Login is off or SSH is not running. Save the displayed SSH host fingerprint for the first tunnel connection.

### Make sure Windows accepts local network traffic

On the Windows PC, check whether the network is Private. In administrator PowerShell on a trusted home network:

```powershell
Set-NetConnectionProfile -InterfaceAlias Wi-Fi -NetworkCategory Private
```

Do this only for a network you trust.

## 9. Create the SSH tunnel from Windows to the Mac

On the Windows PC, open a new PowerShell window. Replace `macuser` with the output of `whoami` on the Mac, and replace `192.168.1.26` with the Mac IP address:

```powershell
ssh -N -o HostKeyAlgorithms=ssh-ed25519 -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:3102:127.0.0.1:3102 -R 127.0.0.1:18080:127.0.0.1:8080 macuser@192.168.1.26
```

The first connection asks you to verify the Mac fingerprint. Compare the displayed `SHA256` fingerprint exactly with the fingerprint saved from the Mac. Type `yes` only if it matches exactly; otherwise answer `no`, stop, and do not enter the Mac password because another SSH server may be answering at that address. Enter the Mac password only after the verified host key is accepted.

Expected result: the terminal appears blank and remains open. This is normal for `ssh -N`; it means the tunnel is running.

Do not close this window while using the Mac host.

## 10. Register the Mac as a host

On the Mac, in the InferQueue folder, first verify that the tunnel reaches the router:

```sh
curl -fsS http://127.0.0.1:18080/api/admin/status
```

Expected exact output:

```json
{"configured":true}
```

Then start the Mac host agent:

```sh
node setup/host.mjs tunnel
```

Expected important output:

```text
Guest access verified
restored machine registration
host agent proxy listening
```

Again, `registered machine` is normal on first registration. Leave this terminal open.

Check `http://localhost:5173/admin` on the Windows router PC.

Expected result:

- the Windows PC is online
- the Mac is online
- each normally has one slot
- active users are zero before testing

## 11. Allow phones and other computers on the same Wi-Fi

This step is optional. Skip it if only the router PC will use the queue.

### Find the Windows PC Wi-Fi address

On Windows PowerShell:

```powershell
ipconfig
```

Find the wireless adapter IPv4 address, for example:

```text
192.168.1.25
```

On macOS, if the Mac is the router, use:

```sh
ipconfig getifaddr en0
```

### Start the Wi-Fi gateway

On the router computer, open another terminal in the InferQueue folder. Replace the example IP with the real router Wi-Fi IP:

```sh
node wifi.mjs 192.168.1.25
```

Expected output:

```text
http://192.168.1.25:5173
```

Keep this terminal open.

Open that URL on the phone or another computer:

```text
http://192.168.1.25:5173/
```

Important requirements:

- The phone and router computer must use the same non-guest Wi-Fi network.
- The router computer must stay awake.
- If the computer receives a new DHCP address, restart `wifi.mjs` with the new address and use the new URL.
- Do not forward ports on the Internet router.

## 12. Access and test the AI chat

### On the router computer

Open:

```text
http://localhost:5173/
```

Select **Join Queue**.

Expected result when a host is available:

- a machine is assigned
- the Open WebUI chat loads inside InferQueue
- the ask counter starts at `0/<configured limit>`, usually `0/5`

### On a phone or another computer

Open the Wi-Fi gateway URL, for example:

```text
http://192.168.1.25:5173/
```

Select **Join Queue**.

### Test one session

In the chat, choose a shared model such as `llama3.1:8b` or `deepseek-r1:8b`, then ask:

```text
What is 6 times 7? Answer with only the number.
```

Expected answer:

```text
42
```

The exact model output is not guaranteed, but a correct concise answer proves the full path is working.

### Test two machines together

With both the Windows host and Mac host online:

1. Join from one browser.
2. Join from a second browser or phone.
3. Expected result: one user is assigned to Windows and one to macOS.
4. Ask a short arithmetic question in both sessions at the same time.
5. A third user should wait in queue because each machine normally has one slot.

When finished, select **Done**.

Expected result in the admin console:

- active users return toward zero
- the next waiting user can take the released slot

## 13. Normal shutdown and restart

### Shutdown

Stop processes in this general order:

1. Host agent terminals: press `Ctrl+C`
2. SSH tunnel terminal: press `Ctrl+C` or close it
3. Wi-Fi gateway terminal: press `Ctrl+C`
4. Browser UI terminal: press `Ctrl+C`
5. Router terminal: press `Ctrl+C`
6. Optionally stop WebUI on each host:

   ```sh
   docker compose -f setup/compose.yaml stop
   ```

Do not use `docker compose down -v` unless you intentionally want to delete WebUI data.

### Restart after reboot

1. Start Docker Desktop/Engine.
2. Start Ollama.
3. On each host, ensure WebUI is running:

   ```sh
   docker compose -f setup/compose.yaml up -d --wait --wait-timeout 300
   ```

4. On the router computer, start the router and browser UI again.
5. Start each host agent again.
6. Recreate the SSH tunnel for remote Mac hosts.
7. Restart the Wi-Fi gateway using the current Wi-Fi IP.

No background startup services are installed by default; these terminals must be started again after reboot unless you create your own service configuration.

## 14. If anything fails

Use the [troubleshooting guide](index.md). It covers exact errors such as SSH timeout, `Empty reply from server`, missing `setup/host.mjs`, port `3001` allocation failures, blank session pages, DNS failures, Docker binding failures, Windows Public network firewall behavior, and high memory use.
