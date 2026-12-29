#!/usr/bin/env bash
# VM-side half of an rl-infra deploy. Runs ON the VM from the deployed tree
# (default /srv/rl-infra; RL_INFRA_ROOT overrides it for tests).
#
# Single source of truth for the apply steps, shared by:
#   - the manual laptop path: deploy.sh rsyncs rl-infra/ to the VM, then runs
#     `ssh <vm> bash /srv/rl-infra/deploy-apply.sh` (this file, just rsynced);
#   - the automatic path: autodeploy/autodeploy.sh runs it locally after it
#     has synced an origin/main tree into /srv/rl-infra.
# This body was the `ssh bash -s` heredoc in deploy.sh until the autodeploy
# split; keep it free of laptop-only assumptions. See deploy.sh's header for
# why each step exists.
set -euo pipefail
cd "${RL_INFRA_ROOT:-/srv/rl-infra}"
chmod +x orchestrator/bin/* gc-sweeper/sweep.sh runner/*.sh cli/rl deploy.sh deploy-apply.sh autodeploy/autodeploy.sh 2>/dev/null || true
# Canonical perms on dirs rl-agent (group rl-fleet) must write — mirrors state/.
chgrp rl-fleet traefik/conf.d 2>/dev/null || true
chmod 2775 traefik/conf.d 2>/dev/null || true
# /srv/rl-infra/.env holds bot tokens + RL_ADMIN_PASSWORD; rl-agent reads it via
# the rl-fleet group, so it must be 640 root:rl-fleet — never world-readable.
chgrp rl-fleet .env 2>/dev/null || true
chmod 640 .env 2>/dev/null || true
# ROK-1900 Q8: approval items are the dashboard's ALONE. The container runs as
# uid 1000 (compose `user: "1000:1004"`); rl-agent / rl-fleet must not read or
# write state/approvals, or an agent could forge a ruling in item.json. So the
# dir is uid 1000, mode 0700 — rl-agent's rl_approval_wait polls the API
# instead of watching the dir. Created BEFORE the dashboard recreate (else
# Docker mkdirs the bind source as root and every submit EACCESs). Creating or
# re-owning it needs root once; a wrong dir STOPS the deploy, it never warns.
APPROVALS_UID=1000
APPROVALS_GID=1004
[[ -d state/approvals ]] \
    || install -d -o "$APPROVALS_UID" -g "$APPROVALS_GID" -m 0700 state/approvals 2>/dev/null || true
# Owner-side repair needs no sudo when this deploy runs as uid 1000.
if [[ "$(stat -c '%u' state/approvals 2>/dev/null)" == "$APPROVALS_UID" ]]; then
    chmod 0700 state/approvals 2>/dev/null || true
    # A numeric mode never clears setgid on a directory (GNU chmod and install
    # both keep it), and a dir created under a setgid parent inherits the bit,
    # so `-m 0700` leaves 2700 and the check below can never pass (hit on the
    # 2026-11-10 deploy). Clear it by name.
    chmod g-s state/approvals 2>/dev/null || true
fi
approvals_have="$(stat -c '%u %a' state/approvals 2>/dev/null || echo missing)"
if [[ "$approvals_have" != "$APPROVALS_UID 700" ]]; then
    echo "FATAL: state/approvals is '$approvals_have' (uid mode); want '$APPROVALS_UID 700' — agents could forge rulings." >&2
    echo "Repair once as root on the VM, then re-run deploy.sh:" >&2
    echo "  sudo install -d -o $APPROVALS_UID -g $APPROVALS_GID -m 0700 /srv/rl-infra/state/approvals" >&2
    echo "  sudo chown -R $APPROVALS_UID:$APPROVALS_GID /srv/rl-infra/state/approvals" >&2
    echo "  sudo chmod g-s /srv/rl-infra/state/approvals" >&2
    exit 1
fi
# ROK-1469: same treatment for the settings bundle rl-agent must READ. rsync
# resets these on every deploy, and an unreadable bundle costs each env its
# shared API keys.
if [[ -d settings ]]; then
    chgrp -R rl-fleet settings 2>/dev/null || true
    chmod 2750 settings 2>/dev/null || true
    chmod 640 settings/bundle.enc 2>/dev/null || true
fi
# ROK-2049 — rl-docker-proxy listens on a unix socket in this dir (no TCP).
# rl:rl-fleet 3770: the proxy (uid 65532, primary gid rl-fleet) creates its 0660
# socket here; rl-agent + rl reach it through the group; sticky stops anyone
# but the proxy from unlinking it. Must exist BEFORE the proxy starts, or the
# daemon mkdirs the bind source root:root 0755 and the proxy cannot bind.
# Fails LOUDLY (unlike the dirs above): a silent no-op leaves rl:rl 3770, the
# proxy cannot create its socket (crash loop) and rl-agent cannot traverse.
mkdir -p run/docker-proxy
if ! chgrp rl-fleet run/docker-proxy || ! chmod 3770 run/docker-proxy; then
    echo "ERROR: could not set run/docker-proxy to rl:rl-fleet 3770. The deploy user must be in rl-fleet: sudo usermod -aG rl-fleet rl, then re-run deploy.sh (new SSH session)." >&2
    exit 1
fi
# ROK-2049 (Codex P1) — apply the proxy's compose config on every deploy. Nothing
# else depends on docker-socket-proxy, so without this a fleet keeps the old
# host-TCP 127.0.0.1:2375 listener (the exposure stays open) while the rsynced
# _state.sh and MCP tools look for a socket that does not exist. `up -d` is a
# no-op when the service is unchanged (and pulls the pinned tag if missing).
# Runs on the raw socket (rl is in docker). Readiness is a real _ping, not -S:
# a socket file left by a killed old container would pass -S before the new
# process binds.
docker compose up -d docker-socket-proxy
proxy_ready() { curl -fsS --max-time 1 --unix-socket run/docker-proxy/docker.sock http://localhost/_ping >/dev/null 2>&1; }
for _ in $(seq 1 30); do
    proxy_ready && break
    sleep 0.5
done
if ! proxy_ready; then
    echo "ERROR: rl-docker-proxy is not answering _ping on run/docker-proxy/docker.sock within 15s. Check: docker logs --tail 30 rl-docker-proxy" >&2
    exit 1
fi
echo "docker-socket-proxy up (unix socket ready)"
# A3-B P3 — scaffold /srv/rl-infra/runners/slot-{1..4}/worktree + state/locks
# with the rl-agent:rl-fleet 2775 the Mutagen beta needs. Nothing created the
# slot-3/4 dirs before, so the Docker daemon mkdir'd the bind-mount sources as
# root and every sync entry failed with permission denied. Idempotent: dirs
# already correct need no privilege, so this stays green running as `rl`.
# Exit 96 NAMES what it could not repair; the `|| true` keeps a deploy from
# aborting on it, and the named lines are the deliverable.
bash runner/ensure-runner-dirs.sh --root /srv/rl-infra || true

# gc-sweeper bakes sweep.sh into its image at build time — rebuild is cheap
# (cached) and a no-op restart when nothing changed.
docker compose build gc-sweeper >/dev/null 2>&1
docker compose up -d gc-sweeper >/dev/null 2>&1
echo "gc-sweeper rebuilt + restarted"
# ROK-1847 — the dashboard runs server.js once at start, so rsynced edits to it
# (and to plan-auth.js, which it imports) stay inactive until a restart.
# --force-recreate restarts it even when the image layers are unchanged.
docker compose up -d --build --force-recreate dashboard >/dev/null 2>&1
echo "dashboard rebuilt + restarted"
