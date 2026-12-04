#!/usr/bin/env bash
# Operator deploy: laptop repo rl-infra/ → VM /srv/rl-infra/.
#
# REPLACES the raw `rsync -avh` in SETUP.md Phase 3.1. That bare rsync
# replicates the LAPTOP's directory permissions onto live VM dirs — which
# strips the group-write + setgid bits rl-agent (group rl-fleet) needs on
# traefik/conf.d. Observed 2026-06-06: after such a deploy, every env-spin
# silently aborted at the Traefik route write (perm denied under set -e) and
# rl_env_destroy couldn't remove route files. This script:
#   1. rsyncs file CONTENT only (--no-perms/--no-owner/--no-group) — existing
#      VM perms are preserved; new files inherit VM-side dir defaults.
#   2. Restores exec bits (new scripts arrive 644 under --no-perms).
#   3. Re-asserts the canonical rl-fleet group-write + setgid on the dirs
#      rl-agent must write (traefik/conf.d — matches the state/ pattern),
#      plus 640 root:rl-fleet on .env (bot tokens — group-readable, never o+r),
#      and FAILS unless state/approvals is uid 1000 mode 0700 (ROK-1900 Q8).
#   3b. Creates the rl-docker-proxy socket dir and applies the proxy's compose
#      config, failing loudly if its unix socket does not appear (ROK-2049).
#   4. Rebuilds + restarts gc-sweeper (its sweep.sh is COPY'd at image build)
#      and the dashboard (ROK-1847: a bind-mounted server.js edit is not live
#      until the node process restarts, and the image must carry every module
#      server.js imports).
#   5. Stamps /srv/rl-infra/.deployed_sha (+ .deployed_source) for rl_status.
# Steps 2-4 live in deploy-apply.sh, which autodeploy/autodeploy.sh also runs.
#
# Usage: ./rl-infra/deploy.sh            (target from RL_DEPLOY_TARGET or default)
#        RL_DEPLOY_TARGET=rl@10.0.0.5 ./rl-infra/deploy.sh
set -euo pipefail

VM="${RL_DEPLOY_TARGET:-rl@192.168.0.132}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SRC/.." && pwd)"

# Autodeploy era: the VM pulls origin/main on its own, so a laptop deploy is
# for emergencies or deliberate branch tests. Warn (never refuse — operator
# ruling 2026-12-04) when it would ship something that is not main as merged.
DEPLOY_BRANCH="$(git -C "$REPO_ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)"
DEPLOY_BRANCH="$(printf '%s' "$DEPLOY_BRANCH" | tr -cd 'A-Za-z0-9._/+-')"
DEPLOYED_SOURCE="laptop:${DEPLOY_BRANCH}"
if [[ "$DEPLOY_BRANCH" != "main" ]]; then
    echo "WARN: deploying from branch '$DEPLOY_BRANCH', not main — the autodeploy holds off until main catches up (or 24h)." >&2
fi
if [[ -n "$(git -C "$REPO_ROOT" status --porcelain -- rl-infra 2>/dev/null)" ]]; then
    DEPLOYED_SOURCE="${DEPLOYED_SOURCE}+dirty"
    echo "WARN: rl-infra/ has uncommitted changes — they ship to the VM, but .deployed_sha names HEAD only." >&2
fi

echo "==> rsync rl-infra/ → ${VM}:/srv/rl-infra/ (content-only, no perms/owner)"
rsync -rltvh --no-perms --no-owner --no-group --omit-dir-times \
    --exclude='.git' \
    "$SRC/" "$VM:/srv/rl-infra/" | tail -3

echo "==> VM-side: exec bits, canonical perms, gc-sweeper + dashboard rebuild"
# The VM-side steps live in deploy-apply.sh (just rsynced above) so the manual
# path and autodeploy/autodeploy.sh run the exact same apply. Same output as
# the former `ssh bash -s` heredoc.
ssh "$VM" bash /srv/rl-infra/deploy-apply.sh

DEPLOYED_SHA=$(git -C "$REPO_ROOT" rev-parse HEAD)
# .deployed_source tells the autodeploy a deliberate operator deploy apart
# from its own (it holds off a laptop branch/dirty deploy instead of
# overwriting it on the next tick).
ssh "$VM" "echo '$DEPLOYED_SHA' > /srv/rl-infra/.deployed_sha && echo '$DEPLOYED_SOURCE' > /srv/rl-infra/.deployed_source"
echo "==> deployed_sha: $DEPLOYED_SHA"
echo "==> done"
