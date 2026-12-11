# rl-infra — Setup Guide

End-to-end provisioning of the remote test fleet. Follow phases in order; each
phase ends with a verification step. Architecture context lives in `README.md` —
this file is the step-by-step.

**Time budget:** ~2 hours start to finish (most of it is the Ubuntu install +
first allinone build).

---

## Phase 0 — Prerequisites

Before you start, gather these. If anything's missing, stop and resolve it —
fixing them mid-flow is more painful than up-front.

| Item | Required value / version | How to check |
| ---- | ------------------------ | ------------ |
| Proxmox VE | 8.x | Web UI footer or `pveversion` |
| Free RAM on Proxmox host | ≥ 16 GB allocatable to one VM (default 2-slot fleet) — ≥ 32 GB for 4-slot via `extra-slots` profile | `free -g` on the Proxmox host |
| Free disk on Proxmox storage | ≥ 250 GB | `pvesm status` |
| Local network static IP plan | One IP for the VM (e.g. `192.168.1.50`) | router DHCP reservations |
| Wildcard DNS capability | Either Pi-hole / AdGuard, dnsmasq, or your router supports `*.rl.lan` | see Phase 2 |
| Laptop SSH keypair | `~/.ssh/id_ed25519` exists | `ls ~/.ssh/id_ed25519.pub` |
| Mutagen on laptop | Will install in Phase 5 | n/a |
| Docker Hub / `pgvector/pgvector:pg16` reachable from the VM | yes | `docker pull pgvector/pgvector:pg16` after VM is up |

If your Proxmox host is on ZFS, the snapshot/rollback feature in `rl snapshot`
will work; if it's on LVM-thin or ext4, snapshots are optional and that command
will no-op gracefully.

---

## Phase 1 — Provision the VM on Proxmox

### 1.1  Download the Ubuntu 24.04 cloud image

On the Proxmox host shell (web UI → host → Shell, or SSH in):

```bash
cd /var/lib/vz/template/iso
wget https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img
```

### 1.2  Create the VM

Pick an unused VMID (e.g. `200`). Adjust storage name (`local-lvm`) to whatever
your Proxmox storage is called.

**Sizing (default 2-slot fleet, 16 GB):** assumes Proxmox host has ~16 GB free.
For the 4-slot fleet via the `extra-slots` compose profile, bump `--cores` to 8.
You do **not** need to double `--memory`: since ROK-1470 the runners share the
VM's RAM dynamically (`mem_limit: 6g` + `mem_reservation: 2g`, over-subscribed)
and heavy tasks queue on a host-memory admission gate rather than each holding a
private tier. ~15 GiB usable is the sizing the fleet is tuned for. If the host
has RAM to spare, see "Optional — Proxmox memory ballooning" below.

```bash
qm create 200 \
  --name rl-infra \
  --memory 16384 \
  --cores 6 \
  --balloon 8192 \
  --net0 virtio,bridge=vmbr0 \
  --scsihw virtio-scsi-pci \
  --ostype l26 \
  --agent enabled=1
qm importdisk 200 /var/lib/vz/template/iso/noble-server-cloudimg-amd64.img local-lvm
# `cache=writeback` is critical for fleet performance: postgres testcontainer
# fsyncs land in the VM's RAM cache, not the host's spinning/SSD storage, which
# brings integration-test wallclock from hours to minutes. Trade-off is host
# crash mid-test loses recent writes — acceptable for a dev/test VM with
# rebuildable state. See ROK-1331 dogfood discovery (2026-05-20).
qm set 200 --scsi0 local-lvm:vm-200-disk-0,cache=writeback
qm resize 200 scsi0 +250G
qm set 200 --ide2 local-lvm:cloudinit
qm set 200 --boot c --bootdisk scsi0
qm set 200 --serial0 socket --vga serial0
```

`--balloon 8192` lets Proxmox reclaim RAM from this VM down to 8 GB if the
host gets pressured (e.g. you grow pelican-panel later). Set `--balloon 0` to
disable; the VM will then hold the full 16 GB hard. While the balloon is on, the admission ledger caps its budget at the
guest's live `MemTotal` minus `RL_ADMISSION_RESERVE_MB` (ROK-1902; see the
README's admission section).

### Optional — Proxmox memory ballooning (ROK-1470)

The fleet's admission gate reads the **host VM's** `MemAvailable`, so anything
that raises that number directly raises how much heavy work can run at once.
Ballooning lets the VM grow into whatever the Proxmox host can spare while
guaranteeing it never drops below the fleet's working set.

Set the **minimum to 15 GiB** (the sizing the 6g/2g runner caps assume) and the
maximum to the largest value the host can give up:

```bash
# min = --balloon (15 GiB), max = --memory (e.g. 24 GiB on a 32 GB host)
qm set 200 --memory 24576 --balloon 15360
qm set 200 --agent enabled=1     # required: the guest agent reports pressure
```

Rules of thumb:

- **Never set `--balloon` below 15360.** Below that the host can reclaim RAM
  the runners are relying on; MemAvailable collapses, every heavy task parks on
  the gate, and long runs start hitting `admission_timeout`.
- Leave the Proxmox host at least 4 GB for itself plus whatever other guests
  need — ballooning reclaims lazily, it is not a substitute for host headroom.
- `--balloon 0` disables ballooning and pins the VM at `--memory`. That is the
  most predictable option and perfectly fine; the fleet does not require
  ballooning, it just benefits from the extra ceiling when it exists.
- Verify from inside the VM after a change: `free -m` (the `available` column
  is what the gate reads) and `rl status` → `mem_available_mb`.
- Raising the ceiling does **not** require touching `RL_HEAVY_TASK_MIN_FREE_MB`.
  Raise that floor only if env stacks start getting squeezed by concurrent
  heavy runs; lower it only if heavy tasks queue more than you like AND you
  have verified the host tolerates the overlap.

### 1.3  Stage the cloud-init file (NEW VMs ONLY)

> **NEVER run this section against the running VM 200.**
> `/var/lib/vz/snippets/rl-infra.cloud-init.yaml` is the file VM 200 reads.
> Copying anything over it, or pointing `qm set 200 --cicustom` anywhere, gives
> VM 200 a new cloud-init instance-id, and cloud-init re-provisions it at its
> next boot (see the warning in 1.4). **The existing VM gets new settings only
> in-guest:** `sudo bash /srv/rl-infra/guest/apply-resilience.sh` — see
> "Memory + network resilience (ROK-2400)" → "Apply on the live VM".

The cloud-init in this repo lives at `rl-infra/proxmox/cloud-init.yaml`.
Before you upload it for a NEW VM (`<new-vmid>` = the id you created in 1.2,
never `200`):

1. Open it locally and replace the placeholder SSH key line:
   ```yaml
   ssh_authorized_keys:
     - ssh-ed25519 AAAA...REPLACE_ME laptop@home
   ```
   with the contents of `~/.ssh/id_ed25519.pub` from your laptop.

2. SCP it to the Proxmox host's snippets storage (Datacenter → Storage → pick
   one that supports "Snippets" content, usually `local`) under a **per-VM
   name** — never over `rl-infra.cloud-init.yaml`:
   ```bash
   scp rl-infra/proxmox/cloud-init.yaml \
       root@proxmox-host:/var/lib/vz/snippets/rl-infra-<new-vmid>.cloud-init.yaml
   ```

3. Tell the NEW VM to use it, before its first boot:
   ```bash
   qm set <new-vmid> --cicustom "user=local:snippets/rl-infra-<new-vmid>.cloud-init.yaml"
   ```

### 1.4  Network — static IP + hostname

Either (a) make a DHCP reservation in your router for the VM's MAC address (run
`qm config 200 | grep net0` to get it), OR (b) set a static via cloud-init's
`ipconfig0`:

```bash
# NEW VMs ONLY, before their first boot:
qm set <new-vmid> --ipconfig0 ip=192.168.1.50/24,gw=192.168.1.1
```

(Adjust subnet + gateway to your LAN.)

> **Never run `qm set --ipconfig0`, `--nameserver`, `--sshkeys` or a new
> `--cicustom` snippet against the LIVE fleet VM.** Proxmox derives the
> cloud-init `instance-id` from the user-data + network-data it generates, so
> any of those changes gives VM 200 a new instance-id at its next boot and
> cloud-init re-provisions it: new SSH host keys (laptop, mcp-rl-fleet and
> Mutagen stop trusting it), a full `apt upgrade` that restarts docker, and the
> whole `runcmd` again, including `chown -R rl:rl /srv/rl-infra` (env Postgres
> data dirs are uid 999 and stop starting). See "Memory + network resilience
> (ROK-2400)" for how the live VM gets its settings instead.

### 1.5  Boot

```bash
qm start 200
```

Watch boot progress via the Proxmox web UI's "Console" tab for VM 200. First
boot runs cloud-init and installs Docker — it takes ~5 minutes. When you see
the `rl-infra ready` message, it's done.

### 1.6  Verify

From your laptop:

```bash
ssh rl@192.168.1.50 'docker version && which docker-compose'
# expect: Docker CE 27+, Server: ... and docker-compose plugin path
```

If SSH fails, the public key wasn't applied — re-check Step 1.3, then
`qm set 200 --ciforce 1 && qm reboot 200`.

---

## Phase 2 — Wildcard DNS for `*.rl.lan`

You need every `*.rl.lan` hostname to resolve to the VM's IP from the laptop.
Pick one option.

### Option A — Pi-hole (recommended if you run one)

In Pi-hole admin → **Local DNS → DNS Records**:

| Domain | IP |
| ------ | -- |
| `rl.lan` | `192.168.1.50` |
| `*.rl.lan` | `192.168.1.50` |

Pi-hole's UI only takes exact hostnames, not wildcards. For true wildcard,
edit `/etc/dnsmasq.d/02-rl-infra.conf` on the Pi-hole host:

```
address=/.rl.lan/192.168.1.50
```

Then `pihole restartdns`. Verify on the laptop: `dig slot-1.rl.lan +short` →
`192.168.1.50`.

### Option B — AdGuard Home

Filters → **DNS rewrites** → add `*.rl.lan → 192.168.1.50`. AdGuard supports
wildcards natively. Verify with `dig` as above.

### Option C — Just `/etc/hosts` (quick start)

Skip true wildcards. Add to laptop `/etc/hosts`:

```
192.168.1.50  rl-infra.lan traefik.rl.lan grafana.rl.lan registry.rl.lan
192.168.1.50  slot-1.rl.lan slot-1-debug.rl.lan
192.168.1.50  slot-2.rl.lan slot-2-debug.rl.lan
192.168.1.50  slot-3.rl.lan slot-3-debug.rl.lan
192.168.1.50  slot-4.rl.lan slot-4-debug.rl.lan
```

Per-env hostnames (`{slug}.rl.lan`) won't resolve until you add each. Fine for
a first smoke test; move to A or B when you're using the fleet daily.

### 2.1  Verify

```bash
ping -c1 traefik.rl.lan
# expect: 64 bytes from 192.168.1.50
```

---

## Phase 3 — Deploy the stack into the VM

### 3.1  Copy the stack files to the VM

From the laptop, in the repo root:

```bash
./rl-infra/deploy.sh        # target override: RL_DEPLOY_TARGET=rl@<ip>
```

This copies docker-compose.yml, the runner Dockerfile, orchestrator scripts,
Traefik/Loki/Grafana configs, and the gc-sweeper — then restores exec bits,
re-asserts the rl-fleet group perms on `traefik/conf.d`, rebuilds the
gc-sweeper image (sweep.sh is baked in at build time), and stamps
`.deployed_sha`.

`deploy.sh` also re-asserts `chgrp rl-fleet /srv/rl-infra/.env` +
`chmod 640 /srv/rl-infra/.env` on every run. That file holds the per-slot
Discord bot tokens and `RL_ADMIN_PASSWORD`; `rl-agent` reads it through the
`rl-fleet` group, so it must stay group-readable but **never** `o+r`. Same
rsync-resets-perms hazard as `traefik/conf.d` — asserted by
`scripts/test/rl-claim-one-slot-doc.test.sh`.

> **Do NOT use a bare `rsync -avh` here.** `-a` replicates the laptop's
> directory permissions onto live VM dirs and strips the group-write + setgid
> bits rl-agent needs on `traefik/conf.d` — after which every env-spin aborts
> at the Traefik route write and `rl_env_destroy` can't remove route files
> (observed 2026-06-06). `deploy.sh` rsyncs content-only and re-asserts perms.

### 3.2  Set the env file

```bash
ssh rl@192.168.1.50
cd /srv/rl-infra
cp .env.example .env
sed -i "s/GRAFANA_ADMIN_PASSWORD=changeme/GRAFANA_ADMIN_PASSWORD=$(openssl rand -base64 18)/" .env
cat .env   # note the password somewhere safe
```

Two optional entries in that file are worth setting now:

- `RL_ADMIN_PASSWORD=<something stable>` — every env seeds `admin@local` with
  it, so `rl_env_spin` hands back the same password on every call.
- `RL_OPERATOR_DISCORD_ID=<your Discord user id>` — digits only (Discord →
  Settings → Advanced → Developer Mode, then right-click yourself → Copy User
  ID). env-spin passes it to bootstrap-admin as `FLEET_ADMIN_DISCORD_ID` and
  that id is upserted as an `admin` row, so signing in to a fleet env with
  Discord OAuth lands you as an admin instead of an ordinary member. Fleet-only
  by construction: bootstrap-admin refuses to promote unless the variable is set
  **and** `DEMO_MODE === 'true'`, and the production image sets neither.
  A value that is not digits-only is ignored (env-spin warns once) and the
  env falls back to promoting the first Discord login instead.
  **If you leave it unset (ROK-1537),** env-spin still passes
  `FLEET_FIRST_DISCORD_LOGIN_ADMIN=true` to the app container, and the **first
  real Discord login** on each fresh env is promoted to admin instead. That is
  usually you, but anyone who signs in first wins. With it set, your id is admin
  from your first login and the first-login promotion is off.
  `rl_env_spin` / `rl_env_deploy` report which case applies as `operator_admin`
  (`configured` / `first-login` / `none`), and `rl_fleet_health` flags the unset
  variable under `config_warnings`. **Existing envs pick either behaviour up
  only after `rl env destroy` + a fresh spin**, because a re-spin reuses the
  running container.
- `RL_DISCORD_TEST_GUILD_ID=<test guild id>` — lets `env-destroy` **and the
  gc-sweeper's reap paths** sweep leaked `⏰` voice channels; see the slot-bot
  section (§ per-slot Discord apps) below.
- `RL_TEST_BOT_TOKEN=<companion test bot token>` — the companion test bot's
  token (ROK-2280). The orchestrator forwards it into the runner as
  `TEST_BOT_TOKEN` (with `RL_DISCORD_TEST_GUILD_ID` as `TEST_GUILD_ID`), only
  for an `rl_validate_ci` task that includes the Discord tier (not `rl
  validate-ci`, a `/push` self-dispatch or `rl_run_on_runner`). It is never
  written under `/workspace` and never logged. No compose restart is needed:
  it is read at the start of each task. Unset, the Discord smoke SKIPs and the
  task log and SKIP row name the missing key. Copy it from the laptop without
  echoing it — **run this once**: it appends, so a second run adds a duplicate
  line (the last one wins). To rotate the token, edit the existing line instead:
  `sed -n 's/^TEST_BOT_TOKEN=/RL_TEST_BOT_TOKEN=/p' tools/test-bot/.env | ssh <vm> 'cat >> /srv/rl-infra/.env'`

### 3.3  Make scripts executable

The rsync may have stripped exec bits. While SSH'd in:

```bash
chmod +x /srv/rl-infra/orchestrator/bin/*
chmod +x /srv/rl-infra/gc-sweeper/sweep.sh
chmod +x /srv/rl-infra/runner/entrypoint.sh
```

### 3.4  Build the runner + sweeper images, start the stack

Still in the VM, `/srv/rl-infra`:

```bash
docker compose build runner-1 gc-sweeper   # builds the 2 custom images
docker compose up -d                       # starts 2 slots + infra (default profile)
# If you've sized the VM for 4 slots and want them all running, instead:
#   docker compose --profile extra-slots up -d
#   # then bump RUNNER_SLOTS=4 in .env and re-run ./orchestrator/bin/init-state
```

First build takes ~6–8 minutes (Playwright base image is large). Subsequent
builds are cached.

### 3.5  Initialize the state files

```bash
./orchestrator/bin/init-state
# expect: claims (4 slots), envs (0 active), audit log path
```

### 3.6  Verify

```bash
docker ps --format 'table {{.Names}}\t{{.Status}}' | sort
```

You should see all of these `Up` and healthy:

```
rl-gc-sweeper      Up
rl-grafana         Up
rl-loki            Up
rl-promtail        Up
rl-registry        Up
rl-runner-1        Up
rl-runner-2        Up
rl-traefik         Up
```

(If you enabled the `extra-slots` profile, you'll also see `rl-runner-3` and
`rl-runner-4`.)

From the laptop, hit a few URLs:

- `http://traefik.rl.lan/dashboard/` — Traefik UI (read-only)
- `http://grafana.rl.lan` — log in with `admin` + the password from Step 3.2
- `http://registry.rl.lan/v2/_catalog` — should return `{"repositories":[]}`

If any are unreachable, jump to **Troubleshooting → DNS / Traefik**.

---

## Phase 4 — Build & publish the allinone image

`rl env spin` pulls from `registry.rl.lan/rl-allinone:<tag>`. Until you publish
at least one image, env spinning will fail. You only do this once; CI can take
over for branch-tagged images later.

### 4.1  Allow insecure pulls from the local registry

The registry runs plain HTTP on the LAN. On the VM, edit
`/etc/docker/daemon.json` and add:

```json
{
  "insecure-registries": ["registry.rl.lan"]
}
```

(Merge with the existing JSON — don't replace.) Then:

```bash
sudo systemctl restart docker
docker compose up -d   # restart the stack after dockerd bounce
```

### 4.2  Build the image (first time, on the VM)

The image build needs the full Raid-Ledger source. Easiest first-time path: do
it on the VM. On the laptop, sync the worktree once:

```bash
rsync -avh --exclude='node_modules' --exclude='dist' \
    ~/Documents/Projects/Raid-Ledger/ \
    rl@192.168.1.50:/srv/rl-infra/build-src/
```

Then on the VM:

```bash
cd /srv/rl-infra/build-src
docker build -f Dockerfile.allinone -t registry.rl.lan/rl-allinone:latest .
docker push registry.rl.lan/rl-allinone:latest
```

This takes ~10–15 minutes the first time (npm install across all workspaces +
Vite build + Nest build).

### 4.3  Verify

```bash
curl http://registry.rl.lan/v2/_catalog
# expect: {"repositories":["rl-allinone"]}

curl http://registry.rl.lan/v2/rl-allinone/tags/list
# expect: {"name":"rl-allinone","tags":["latest"]}
```

### 4.4  (Later) — automate branch image builds

Eventually each branch should produce its own tag. The cheap version: a
post-receive hook on the VM, OR a GitHub Actions workflow that builds and
pushes `registry.rl.lan/rl-allinone:<branch-slug>`. Not required for the
first cut — `latest` is enough to test the loop.

---

## Phase 5 — Laptop-side setup

### 5.1  Install Mutagen

```bash
brew install mutagen-io/mutagen/mutagen
mutagen daemon start
```

Verify: `mutagen version` prints `0.18.x` or newer.

### 5.2  SSH config

Edit `~/.ssh/config`, add:

```sshconfig
Host rl-infra
  HostName 192.168.1.50
  User rl
  IdentityFile ~/.ssh/id_ed25519
  ServerAliveInterval 30
  ServerAliveCountMax 4

# VSCode Remote-SSH targets — one per slot.
Host rl-slot-1
  HostName 192.168.1.50
  User rl
  IdentityFile ~/.ssh/id_ed25519
  RequestTTY force
  RemoteCommand docker exec -it rl-runner-1 bash
Host rl-slot-2
  HostName 192.168.1.50
  User rl
  IdentityFile ~/.ssh/id_ed25519
  RequestTTY force
  RemoteCommand docker exec -it rl-runner-2 bash
# If you enable the `extra-slots` compose profile, add rl-slot-3 and rl-slot-4
# blocks too (same shape, just bump the runner-N container name).
```

Test: `ssh rl-infra 'echo ok'` → `ok`.

### 5.3  Environment variables

Append to `~/.zshrc` (or `~/.bashrc`):

```bash
export RL_PROXMOX_HOST=rl-infra
export RL_PROXMOX_USER=rl
# RL_TARGET defaults to auto — leave unset unless overriding.
```

Reload: `source ~/.zshrc`.

### 5.4  Put `rl` on your PATH

Two equivalent options.

**Option A — symlink (simpler):**

```bash
ln -s ~/Documents/Projects/Raid-Ledger/rl-infra/cli/rl /usr/local/bin/rl
```

**Option B — PATH:**

```bash
echo 'export PATH="$HOME/Documents/Projects/Raid-Ledger/rl-infra/cli:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

Verify: `which rl` resolves to the right file.

### 5.5  VSCode setup

1. Install the **Remote - SSH** extension.
2. VSCode settings.json → add: `"remote.SSH.enableRemoteCommand": true`.
3. Command Palette → "Remote-SSH: Connect to Host" → `rl-slot-1`. VSCode opens
   a window connected to the runner container's filesystem.
4. Open folder `/workspace`.
5. Copy `rl-infra/vscode/launch.json` to `.vscode/launch.json` in that
   `/workspace` view. (You're inside the runner now, so this writes into the
   runner's filesystem, which Mutagen will sync back when you claim a slot.)

### 5.6  Verify end-to-end

From the laptop:

```bash
rl doctor
```

Expected output:

```
=== rl doctor ===
RL_TARGET (resolved): remote
RL_AGENT_ID:          sdodge-a1b2c3d4
RL_PROXMOX_HOST:      rl-infra
SSH connect:          ok
Orchestrator:         ok
Mutagen daemon:       Running
Active sync sessions: 0
```

Any `FAILED` lines → see **Troubleshooting**.

---

## Phase 6 — First claim (smoke test)

This proves the whole loop works.

### 6.1  Claim a slot

```bash
cd ~/Documents/Projects/Raid-Ledger
git checkout main      # or any branch
rl claim --branch $(git branch --show-current)
```

Expected output:

```json
{
  "ok": true,
  "slot": 1,
  "agent_id": "sdodge-a1b2c3d4",
  "branch": "main",
  "hostnames": { "web": "slot-1.rl.lan", "debug": "slot-1-debug.rl.lan" },
  "worktree": "/srv/rl-infra/runners/slot-1/worktree",
  "container": "rl-runner-1",
  "shell_cmd": "docker exec -it rl-runner-1 tmux attach -t main"
}

claimed slot 1
  worktree synced to: /srv/rl-infra/runners/slot-1/worktree
  shell:       rl shell
  web url:     https://slot-1.rl.lan
  debug url:   https://slot-1-debug.rl.lan
```

Behind the scenes: Mutagen created a sync session, started uploading your
worktree, and the heartbeat daemon is now running in the background.

### 6.2  Watch the sync complete

```bash
mutagen sync list rl-slot-1
# look for: "Status: Watching for changes" — that's the steady state
```

First sync takes 30–90s depending on repo size. Mutagen prints
`Status: Staging files on beta` while it's working.

### 6.3  Shell into the runner

```bash
rl shell
```

You're now in a tmux session inside `rl-runner-1`. Verify:

```bash
ls /workspace                          # your code
ls /workspace/node_modules || echo MISSING
```

`node_modules` won't be synced (Mutagen excludes it) and lives in a named
volume per slot. First time, install:

```bash
cd /workspace
npm install
npm run build -w packages/contract
```

This populates `runner-1-node-modules` and persists across rebuilds.

Detach tmux: `Ctrl-b d` (you stay attached on next `rl shell`).

### 6.4  Spin a smoke env

```bash
exit   # leave the SSH session if you're still in it
rl env spin smoke-test
```

Expected output:

```json
{
  "ok": true,
  "slug": "smoke-test",
  "url": "https://smoke-test.rl.lan",
  "slot": 1,
  "app_container": "rl-env-smoke-test-allinone",
  "pg_container": "rl-env-smoke-test-pg"
}
```

If you used Option C (`/etc/hosts`) for DNS, add `192.168.1.50 smoke-test.rl.lan`
first or skip this verification.

### 6.5  Hit the env

```bash
curl https://smoke-test.rl.lan/api/health
# expect: {"status":"ok","db":{"connected":true},...}
```

Open `https://smoke-test.rl.lan` in a browser — Raid Ledger should load with
DEMO_MODE prefilled credentials.

### 6.6  Tear it down

```bash
rl env destroy smoke-test
rl release
```

`rl status` should show all 4 slots free and 0 active envs.

---

## Phase 7 — VSCode debugger (Node `--inspect`)

You've already done the SSH config in Phase 5. Now wire up the debugger.

### 7.1  Start the API with --inspect

In `rl shell`:

```bash
cd /workspace/api
NODE_OPTIONS='--inspect=0.0.0.0:9229' npm run start:dev
```

Wait for `Nest application successfully started`.

### 7.2  Attach from VSCode

In your laptop VSCode (Remote-SSH window on `rl-slot-1`):

1. F5 (or Run → Start Debugging).
2. Pick `Attach to API (in-runner)`.
3. Set a breakpoint in `api/src/auth/auth.controller.ts`.
4. Hit a protected endpoint via `curl https://slot-1.rl.lan/api/...`.
5. VSCode pauses on the breakpoint.

### 7.3  Alternative — attach from laptop without SSH session

If you'd rather attach from a "regular" VSCode window (not Remote-SSH):

1. Open the repo locally.
2. Pick `Attach via Traefik (from laptop)` from launch.json.
3. Make sure `slot-1-debug.rl.lan` resolves (DNS / hosts).

The connection goes laptop → Traefik → runner :9229. Stack frame paths will
still resolve correctly because `localRoot` + `remoteRoot` are mapped to
`/workspace`.

---

## Phase 8 — Make it the default for your flow

Now that everything works, flip the default for the Raid-Ledger skills.

### 8.1  Always-on RL_TARGET

In `~/.zshrc`:

```bash
export RL_TARGET=auto   # explicit, though it's already the default
```

`auto` means: probe SSH at session start, use remote if reachable, local if not.
On the plane → `RL_TARGET=local` (per-command) or unset it after explicitly
forcing local once.

### 8.2  Trust the existing skill flows

`/build`, `/fix-batch`, `/bulk`, `/dispatch`, `/push`, `/handover`, and
`/status-report` already know about `rl claim` / `rl validate-ci` (see their
SKILL.md headers and `_shared/rl-infra-fleet.md`). They auto-route when
`RL_TARGET=remote`.

`scripts/validate-ci.sh` self-dispatches to `rl validate-ci` in remote mode, so
nothing in the existing push pipeline needs editing on your side.

### 8.3  Daily flow

```bash
rl claim --branch $(git branch --show-current)   # start of session
# … edit on laptop, Mutagen syncs continuously, run heavy stuff via rl …
rl release                                       # end of session
```

That's it.

---

## Memory + network resilience (ROK-2400)

Why: on 2026-12-01 a guest OOM storm (16 GiB, **no swap**) stalled
`systemd-networkd`; eth0 went to `Failed`, its DHCP client stopped, the lease
ran out ~16 h later and the VM sat `running` with no IPv4 for 21 h until a
`qm reset`. The fix has two halves: stop the OOM storm (zram + earlyoom +
control-plane OOM protection) and make eth0 unable to lose its address
(netplan `critical: true` + `accept-ra: false`, plus a watchdog that re-heals
it).

**Two paths, never mixed:**

- **The live VM (200) gets it ONLY from `guest/apply-resilience.sh`.** Do not
  copy the new `proxmox/cloud-init.yaml` to `local:snippets/`, do not point
  `--cicustom` at it, and do not change `ipconfig0` (see the warning in 1.4:
  any of these re-provisions the VM). Editing the repo file changes nothing on
  VM 200 by itself: Proxmox reads the copy at
  `/var/lib/vz/snippets/rl-infra.cloud-init.yaml` on proxmox32, and only
  `scp` + `qm set --cicustom` would change what the VM sees.
- **New VMs** get the same files from `proxmox/cloud-init.yaml` at first
  boot (`scripts/test/rl-infra-cloud-init.test.sh` keeps the two identical).

Read-only check on proxmox32, before and after any Proxmox-side change to VM
200 (it changes nothing):

```bash
qm cloudinit dump 200 meta      # prints instance-id: <hash>
```

Record that `instance-id`. **If it ever differs from the value you recorded,
do not boot or reboot VM 200** — cloud-init would re-provision it at the next
boot. Put the old settings back first, until the id matches again.

What it installs: `systemd-zram-generator` (zram0 = RAM/4, zstd, priority
100), `vm.swappiness=100` + `vm.min_free_kbytes=131072`, `earlyoom` (prefers
the Node test processes — comm `MainThread`/`node`/jest/vitest — and the
Playwright browsers, largest first; avoids sshd/dockerd/containerd/systemd*/
postgres/traefik/mutagen/qemu-ga), `OOMScoreAdjust=-900` drop-ins for docker
and systemd-networkd (sshd already runs its listener at -1000 and containerd
ships -999; no `MemoryMin`, which would be inert without a `system.slice`
floor), persistent journald (4 GiB, 30 days), sar history 28 days,
`qemu-guest-agent`, and `rl-net-watchdog.timer`.

**Runner swap cap:** `docker-compose.yml` now sets `memswap_limit: 6g` (equal
to `mem_limit`) on every runner, so a runner still hits its own clean 6 GiB
cgroup OOM instead of swapping another 6 GiB into the shared zram.
`./rl-infra/deploy.sh` syncs the file but does **not** recreate runners, so
apply it while the fleet is idle (recreating a runner kills its in-flight
task), before or together with the apply below:
`ssh rl@192.168.0.132 'cd /srv/rl-infra && docker compose up -d --no-deps runner-1 runner-2'`
(add `--profile extra-slots ... runner-3 runner-4` if slots 3-4 run). Check:
`docker inspect -f '{{.HostConfig.Memory}} {{.HostConfig.MemorySwap}}' rl-runner-1`
prints two equal numbers.

**Apply on the live VM** (once, from the laptop, after `./rl-infra/deploy.sh`):

```bash
ssh rl@192.168.0.132 'sudo bash /srv/rl-infra/guest/apply-resilience.sh --dry-run'
ssh rl@192.168.0.132 'sudo bash /srv/rl-infra/guest/apply-resilience.sh'
```

- Exit codes: `0` done, `1` a step **FAILED** (each failed step is listed at
  the end — fix the cause and re-run), `3` the eth0 step was deferred.
- It never restarts docker or containerd (it lowers `oom_score_adj` on their
  running PIDs instead, never raising a score that is already lower).
- "Already applied" is checked against the live state, not only the files:
  zram0 in `swapon`, the sysctls, earlyoom and the watchdog timer enabled and
  active, networkd's eth0 file carrying `KeepConfiguration`. Anything not live
  is activated again on the next run.
- The eth0 step is **deferred (exit 3)** while any fleet task is running or an
  admission hold exists; re-run when idle, or pass `--force` in a quiet window.
  When it runs it: checks cloud-init's eth0 is DHCP and that the merged config
  generates (also in `--dry-run`), keeps the previous file, runs `netplan
  generate`, arms a transient `rl-netplan-revert.timer` (120 s, survives your
  SSH session dropping), runs `networkctl reload` + `reconfigure eth0`, and
  cancels the timer only once eth0 holds its IPv4 address with
  `KeepConfiguration` for 3 s. Otherwise it restores the previous file at once
  (or the timer does), so a bad file is never left for the next boot.
- Verified means: eth0 holds its IPv4 address and a default route, networkd
  reports it `routable` + `configured`, and its file has `KeepConfiguration`,
  for 3 s in a row.
- The generate/arm/reconfigure/verify/cancel part runs **detached from your SSH
  session**, so the reconfigure blip dropping the session cannot stop it from
  cancelling the timer. **If your SSH session drops, wait ~2 min, reconnect and
  read `/var/lib/rl-resilience/netplan-confirm.log`** (it ends with "revert
  timer cancelled" or a `FAILED:` line), then re-run the script; a re-run on an
  applied VM prints "already applied".
- A reboot inside the 120 s window keeps the new file unverified (the timer
  lives in `/run`); that is safe, because `netplan generate` already accepted it.

**Verify:**

```bash
ssh rl@192.168.0.132 'swapon --show; sysctl vm.swappiness;   systemctl is-active earlyoom qemu-guest-agent rl-net-watchdog.timer;   grep -h KeepConfiguration /run/systemd/network/*eth0*.network;   cat /proc/$(systemctl show -p MainPID --value systemd-networkd)/oom_score_adj;   systemctl list-timers rl-netplan-revert.timer --no-pager;   journalctl -u rl-net-watchdog -n 5 --no-pager'
qm guest cmd 200 ping && echo agent-ok      # on proxmox32
```

Expect `/dev/zram0`, `100`, three `active`, `KeepConfiguration=true`, `-900`
and **no** `rl-netplan-revert.timer`. The watchdog logs `net-watchdog: eth0
lost address, reconfiguring` (or `lost default route` / `networkd link state
failed`) when it acts; it waits 5 min between actions, restarts
`systemd-networkd` after 3 failed reconfigures and never reboots. Search for
it with `journalctl -t net-watchdog`.

**Optional on proxmox32** (not done by the script; needs a cold restart of VM
200 in a quiet window, wrapped in an uptime-kuma maintenance):

- Stop auto-ballooning: `qm set 200 --balloon 0` (VM 200 currently has
  `--balloon 8192`, below the 15360 floor in "Optional — Proxmox memory
  ballooning" above). This moves pressure to the host, which already swaps the
  pelican VM — check `free -m` on proxmox32 first. It is not a cloud-init
  setting, but run `qm cloudinit dump 200 meta` before and after anyway.
- `qm set 200 --agent enabled=1` is already set; the guest agent now exists to
  answer it.
- There is deliberately **no** "pin a static `ipconfig0`" step for the live
  VM: it would re-provision it, and `critical: true` already means the DHCP
  address is never dropped. Keep the UniFi DHCP reservation.

Revert in the guest (quiet window): `sudo systemctl disable --now
rl-net-watchdog.timer earlyoom`, `sudo swapoff /dev/zram0`, then `sudo rm
/etc/netplan/90-rl-eth0-resilience.yaml /etc/systemd/zram-generator.conf
/etc/sysctl.d/99-rl-resilience.conf /etc/default/earlyoom
/etc/systemd/system/*.service.d/50-rl-oom-protect.conf
/etc/systemd/journald.conf.d/50-rl-retention.conf
/etc/systemd/system/rl-net-watchdog.* /usr/local/sbin/rl-net-watchdog`, then
`sudo systemctl daemon-reload && sudo netplan generate && sudo networkctl
reload`.

---

## Troubleshooting

### `rl claim` returns "no_free_slot"

All 4 slots are busy. `rl status` shows who holds them. If a claimant is
genuinely dead, the gc-sweeper releases stale claims every 15 min (heartbeat
timeout 5 min). To force a sweep: `rl gc`.

### `rl doctor` says `SSH connect: FAILED`

- Check `ssh rl-infra 'echo ok'` directly. If that fails, your SSH key isn't on
  the VM. Re-check cloud-init step 1.3, or copy manually:
  `ssh-copy-id rl@192.168.1.50`.
- If SSH works but `rl doctor` still fails, check `RL_PROXMOX_HOST` matches the
  SSH config Host alias.

### Mutagen "agent installation failed"

The VM is missing the mutagen-agent binary. Either:

- The cloud-init step that installed it failed → SSH in and:
  `curl -fsSL https://github.com/mutagen-io/mutagen/releases/download/v0.18.1/mutagen_linux_amd64_v0.18.1.tar.gz | tar -xz -C /usr/local/bin mutagen mutagen-agent && chmod +x /usr/local/bin/mutagen*`
- Mutagen version on the laptop doesn't match — both sides should be 0.18.x.

### `rl env spin` fails with "no such image"

You skipped Phase 4. Build + push `registry.rl.lan/rl-allinone:latest` first.

### `rl env spin` fails with "manifest unknown" or "x509: cert signed by unknown"

You forgot to mark the registry as insecure (Phase 4.1). Edit
`/etc/docker/daemon.json` on the VM, add the `insecure-registries` entry,
restart docker.

### Traefik returns 404 for `slot-N.rl.lan`

The runner container hasn't booted yet, OR the labels didn't apply. Check:

```bash
ssh rl-infra 'docker logs rl-traefik 2>&1 | grep -i error | tail'
ssh rl-infra 'docker inspect rl-runner-1 --format "{{ json .Config.Labels }}" | jq .'
```

If labels are missing, your `docker-compose.yml` was edited or the stack didn't
pick up the file → `docker compose up -d --force-recreate runner-1`.

### Grafana shows "no data" in Loki dashboards

Promtail isn't shipping. Check:

```bash
ssh rl-infra 'docker logs rl-promtail 2>&1 | tail'
```

Common cause: it can't reach `/var/run/docker.sock`. Verify the bind mount in
the compose file is correct and the host docker daemon is running.

### Tests fail in the runner with "out of memory"

Since ROK-1470 every runner is `mem_limit: 6g` + `mem_reservation: 2g` and the
caps are shared dynamically across the 15 GiB VM, so a single heavy run has
room. Before raising anything, check what actually happened:

```bash
rl status --pretty            # heavy_running / heavy_waiting / mem_available
docker inspect rl-runner-1 --format '{{.State.OOMKilled}} {{.HostConfig.Memory}}'
```

- **`OOMKilled=true` on one runner** — the run genuinely exceeded 6 GiB. Check
  the V8 ceiling first: `validate-ci.sh` derives 75% of the cgroup limit
  (4608 MB at 6g) and the container's `NODE_OPTIONS` is pinned to the same
  value. A suite that needs more than that wants sharding
  (`--only-integration`, `--only-unit --no-coverage`), not a bigger cap.
- **Several containers killed at once / the whole VM thrashing** — the host ran
  out, which means something bypassed the admission gate. Confirm the heavy
  task was dispatched with `--weight heavy` (`rl_task_inspect` → `.weight`);
  a task recorded as `light` is not gated.
- **Everything is idle but heavy tasks never start** — that is the gate, not an
  OOM: `mem_available_mb` is below `RL_HEAVY_TASK_MIN_FREE_MB`. Find the
  memory hog (usually a forgotten env stack: `rl env list`) rather than
  lowering the floor.

Raise `mem_limit` only after the above rules it out, and remember the caps are
already over-subscribed — raising one runner's ceiling takes headroom from
whatever runs next to it.

### Heartbeat daemon running forever after I closed the terminal

The bg daemon's pidfile is at `~/.rl-heartbeat-<slot>.pid`. If `rl release`
didn't clean it up (e.g. SSH was already down):

```bash
kill $(cat ~/.rl-heartbeat-*.pid)
rm ~/.rl-heartbeat-*.pid
```

The sweeper will then auto-release the slot within ~5 min anyway.

### Need to start over

```bash
ssh rl-infra
cd /srv/rl-infra
docker compose down -v   # drops volumes (loses Loki history + node_modules caches)
rm -rf state/*
./orchestrator/bin/init-state
docker compose up -d
```

`-v` is destructive — only use it if you're ok losing log history and per-slot
node_modules.

---

## Operator quick reference

```bash
rl claim --branch foo       # start
rl status                   # who's where
rl shell                    # tmux in your slot
rl env spin smoke           # prod-like env at smoke.rl.lan
rl db smoke --web           # pgweb in browser
rl logs '{rl_slot="1"}'     # Grafana with filter
rl validate-ci --full       # ship-it
rl release                  # end
```

Architecture diagram + design rationale: `README.md`.
Per-skill changes when `RL_TARGET=remote`: `.claude/skills/_shared/rl-infra-fleet.md`.

---

## Phase 9 — Slot-stable hostnames for OAuth (ROK-1324)

Discord OAuth (and any strict-redirect-URI provider) requires every callback URL to be pre-registered in the developer portal. Per-slug URLs (`<slug>test.gamernight.net`) can't satisfy that — slugs are arbitrary. Solution: **slot-stable hostnames** (`slot-1.gamernight.net`, `slot-2.gamernight.net`) registered once, routed to whichever env is currently on that slot.

This is a one-time setup; once done, "Continue with Discord" works on any fleet env.

### 9.1  DNS (Cloudflare)

`slot-N.gamernight.net` needs to resolve to the same target as `*.gamernight.net`.

- If your wildcard is already `*.gamernight.net` (single-level), `slot-1` and `slot-2` are already covered — no DNS change.
- Verify: `dig +short slot-1.gamernight.net` returns your reverse-proxy / VM target IP.
- If your wildcard is more restrictive (e.g. `*test.gamernight.net`), add explicit A or CNAME records for `slot-1` and `slot-2`.

### 9.2  Discord developer portal — one APP PER SLOT (ROK-1469)

Each runner slot runs its **own** Discord application. Before ROK-1469 every
env shared one bot token, so two live envs fought over a single gateway
session: whichever container connected last owned the socket and the other
env's embeds silently went nowhere. Per-slot apps remove the collision — and
they are what makes concurrent Discord smoke on two slots possible at all.

**For each slot N (1–4):**

1. https://discord.com/developers/applications → **New Application** → name it
   `Raid Ledger Test Slot N` (the name shows up in `bot_identity.app_name`).
2. **Bot** → Add Bot → copy the token → **OAuth2 → General** → copy the client
   id and client secret.
3. **OAuth2 → General → Redirects** — add **BOTH** URLs. The second one is not
   optional: account-linking uses a different callback path than login, and a
   missing link redirect fails only when a tester clicks "Link Discord",
   long after the env looks healthy.
   - `https://slot-N.gamernight.net/api/auth/discord/callback`
   - `https://slot-N.gamernight.net/api/auth/discord/link/callback`
4. **Bot → Privileged Gateway Intents** → enable Server Members + Message
   Content (matching the dev app), then invite the bot to the test guild with
   the same permission set the dev app uses.
5. Write the three values into `/srv/rl-infra/.env` (operator-only, never in
   git, never echoed by an agent tool):

   ```
   RL_SLOT_N_DISCORD_BOT_TOKEN=...
   RL_SLOT_N_DISCORD_CLIENT_ID=...
   RL_SLOT_N_DISCORD_CLIENT_SECRET=...
   RL_SLOT_N_DISCORD_APP_NAME=Raid Ledger Test Slot N   # optional, cosmetic
   RL_DISCORD_TEST_GUILD_ID=...   # shared test guild id, one value for all slots
   RL_TEST_BOT_TOKEN=...          # companion test bot token, see §3.2 (ROK-2280)
   ```

`RL_DISCORD_TEST_GUILD_ID` is a public id (Developer Mode → right-click the
guild → Copy Server ID) — the same guild as the CI `TEST_GUILD_ID` secret in
`.github/workflows/discord-smoke.yml`. `env-destroy` uses it to delete the
leftover `⏰ <game> — Playing now` voice channels that now-sessions create via
the slot bot (ROK-1508). When it is unset the sweep is skipped loudly
(ROK-1611): `env-destroy` prints
`discord sweep: SKIPPED — RL_DISCORD_TEST_GUILD_ID unset in /srv/rl-infra/.env`
on stderr and writes a `discord-ephemeral-skipped` line to `state/audit.log`
carrying the reason. It is still a skip, though, so those channels accumulate
until the next Discord smoke run breaks on them. To clear a backlog that built
up meanwhile, run `orchestrator/bin/discord-sweep --slot N`: it is a dry run by
default, `--delete` acts, and `--older-than-hours` defaults to 6 (minimum 1).

**The gc-sweeper sweeps too (ROK-1515).** An env that the sweeper reaps —
orphan, unhealthy, TTL-expired, or cascaded from a dead/hoarded claim — never
runs `env-destroy`, so before ROK-1515 those reaps leaked their `⏰` channel.
`rl-gc-sweeper` now receives the same credentials via `env_file: .env` in
`docker-compose.yml` and sources `_bot_identity.sh` + `_discord_sweep.sh` from
a read-only `./orchestrator/bin:/orchestrator-lib:ro` mount
(`DISCORD_SWEEP_LIB_DIR`). Two operational consequences:

- **`env_file` is read only when the container is CREATED.** After adding or
  rotating any `RL_SLOT_N_DISCORD_*` value or `RL_DISCORD_TEST_GUILD_ID`, run
  `docker compose up -d gc-sweeper` (a plain `restart` keeps the old env).
- The count shows up in `state/audit.log` as the `discord-ephemeral-swept`
  outcome, carrying `slot`, `slug`, `matched` and `deleted`. If the
  `/orchestrator-lib` mount is missing (fresh deploy from an older compose
  file), the sweeper skips the sweep silently and reaps exactly as before.
- **Kill switch: `RL_DISCORD_SWEEP_DISABLED=1`.** Set it in
  `/srv/rl-infra/.env` and run `docker compose up -d gc-sweeper` (recreate, not
  restart — see the bullet above) to stop all `⏰` deletions without touching
  the reapers or redeploying. This matters more than it did under ROK-1508: the
  sweeper runs on a 15-minute loop, and `discord_sweep_ephemeral_voice` is
  **guild-wide** — it deletes every `⏰` voice channel in
  `RL_DISCORD_TEST_GUILD_ID`, not just the reaped env's. It only fires when a
  reap actually destroyed an env (a dead-claim release on a slot that never
  spun one does not sweep), but a reap on slot 1 will still take a live slot 2
  env's channel with it. Same variable works for `env-destroy`.

`env-spin` injects these into the env container and `env-settings-overlay`
UPSERTs them into the env's `app_settings` after `sync_settings` — so the env
runs as its slot's app even though the laptop sync copied the operator's rows.
Verify with `rl env inspect <slug> | jq .bot_identity` (client id + app name;
the token and secret are never returned by any tool).

**Enabling slots 3–4 (`extra-slots` compose profile) — checklist, not optional:**
repeat steps 1–5 for slots 3 and 4 (two apps, both redirects each, both
`.env` blocks). Symptom when skipped: Discord login works on slots 1–2 and
fails on 3–4 with Discord's "invalid redirect_uri" page (observed
2026-09-02); a missing `RL_SLOT_3_*` block is quieter — the env falls back to
whatever `sync_settings` copied and `bot_identity.configured` reads `false`.
DNS needs nothing extra when the wildcard covers `*.gamernight.net`.

Host dirs no longer need a manual step: `rl-infra/deploy.sh` runs
`bash rl-infra/runner/ensure-runner-dirs.sh`, which creates
`/srv/rl-infra/runners/slot-{1..4}/worktree` and `/srv/rl-infra/state/locks` as
`rl-agent:rl-fleet` mode `2775` and exits **96** naming anything it could not
repair. Before A3-B P3 nothing created the slot-3/4 dirs at all, so the Docker
daemon mkdir'd the bind-mount sources as root and the Mutagen beta (connecting
as `rl-agent`) failed every entry with permission denied, leaving `/workspace`
empty. If you see that again, re-run the scaffold as root:
`sudo bash /srv/rl-infra/runner/ensure-runner-dirs.sh`.

**Bundle file ownership (shared API keys, Phase 9.3 companion):** the settings
bundle is WRITTEN by the operator (`rl`) and READ by the orchestrator
(`rl-agent`, group `rl-fleet`). `rl settings push` therefore sets
`chgrp rl-fleet` + `chmod 2750` on `/srv/rl-infra/settings` and `chmod 640` on
`bundle.enc`, and `rl-infra/deploy.sh` re-asserts both (rsync resets them). It
is never world-readable — it holds every community API key. Symptom when the
group is wrong: envs come up with their slot Discord identity but NONE of the
shared keys; since ROK-1469 the overlay reports
`bundle_warning: settings bundle unreadable by rl-agent: …` instead of
silently treating it as absent.

**Clean-up once every slot has its own app:** remove the
`https://slot-N.gamernight.net/...` redirects from the shared **Dev** app.
They are what let two envs authenticate against one identity, which is the
state this phase replaces; leaving them there means a slot whose `.env` block
is missing silently keeps working on the shared identity and the regression
is invisible until two envs collide again.

### 9.3  How it works at runtime

When `rl env spin --slug foo` runs on slot 1:

- Traefik route covers BOTH `footest.gamernight.net` AND `slot-1.gamernight.net` (single route file at `traefik/conf.d/env-foo.yml`).
- The allinone container receives `DISCORD_CALLBACK_URL=https://slot-1.gamernight.net/api/auth/discord/callback` as an env var. The existing `DiscordStrategy` in `api/src/auth/discord.strategy.ts` reads this directly — no API code change required.
- `rl env spin` output (and the `rl_env_spin` / `rl_env_deploy` MCP responses) carry a new `slot_url` field. Use that for OAuth-flow test steps; use the per-slug `url` for everything else.

### 9.4  What happens when a slot is empty

If no env is on `slot-N`, Traefik has no matching route → 502 Bad Gateway. There's no friendly placeholder page (v1 trade-off). Document this for testers who might bookmark `slot-1.gamernight.net` directly.

### 9.5  Test plan deep-link guidance

When writing test plans via `rl_test_plan_create`, use the slot URL for steps that exercise OAuth login:

```js
{ description: "Sign in with Discord",
  test_url: "https://slot-1.gamernight.net/login",   // slot URL, not per-slug
  expected: "Lands on the home page authenticated as your Discord user" }
```

Use the per-slug URL (`<slug>test.gamernight.net`) for everything else — it's the friendlier name and reflects which env the tester is poking at.
