---
name: overnight
description: "Run a Lead session through the night with no fixed stop. Phase A (~30 min, operator awake): boot, draft a ranked NIGHT-PLAN for the next 6–8 h, collect the rulings it needs, get a go. Phase B (operator asleep): execute the plan autonomously, applying reversible calls and parking the rest, relaying to a fresh Lead near the context threshold. Phase C: leave a refreshed CURRENT-STATE, a morning brief artifact and ready-to-run ruling questions. Use when the operator says /overnight, 'plan the night', 'work while I sleep'. `/overnight --resume <plan>` is how a relayed Lead picks up."
---

# Overnight

A **Lead session** (`.claude/skills/lead/SKILL.md`) with an overlay: follow `/lead` §1–§7 for everything not overridden here. Sub-agents never invoke this skill. Recipes (NIGHT-PLAN format, screen capture, standby chain, slide deck): **`docs/runbooks/overnight.md`** — read the section named at each step.

Arguments: none → Phase A. `--resume <path to NIGHT-PLAN>` → **Resume**.

## Phase A — plan the night (operator awake, ≤30 min, ≤6 Lead turns)

1. **Boot** as `/lead` §1 in one batched turn, plus: `rl_status` disk/memory, open PRs + CI state, envs + death times (created + 24 h), `rl_approval_list` (`pending-approval/INDEX.md` only if the dashboard is down). Fold last night's `project_overnight_<date>.md` into `project_overnight_archive.md` (body under `## <date>`, delete the per-night file, keep ONE index line).
2. **Draft `planning-artifacts/NIGHT-PLAN-YYYY-MM-DD.md`** (MAIN checkout): Window, §1 Ranking, §2 Waves, §3 Per-story lanes, §4 File-conflict guards, §5 Stretch, §6 Progress, §7 Morning batch — format in the runbook. Rules: candidates in sprint order (fix → tech-debt → small → feature unless state says otherwise); a story is RUN only if nothing in it waits on an unruled call; unruled design = spec + mockup only (`rl_approval_submit`). Concurrency: ≤2 heavy fleet tasks, 1 image build, ONE Playwright tier, ONE verify lane (shared Browser pane), ≤4–6 dev lanes, Discord smokes serialised (shared guild).
3. **Pre-flight:** one or two `AskUserQuestion` calls (≤4 questions, recommendation first and labelled "(Recommended)", context and mockup paths inside each). Ask only what changes tonight: rulings that turn "spec only" into "RUN to PR", what only the operator can do before sleeping (own-Discord steps, infra deploy, prod pull), wake time. Show the plan summary (≤25 lines) and ask **Go / Adjust** last.
4. **On Go**, before spawning: write memory `project_overnight_YYYY_MM_DD.md` (type project: the go in the operator's words, timestamp, wake time, plan path, the standing rules — this is the authorisation every relay acts on); `mcp__ccd_host__request_keep_awake` for the window; the **10 standby relay Leads** started on this operator turn at the latest, ids in §6 (runbook → "Standby chain"); then wave 1.

## Standing rules for the night (operator ruling 2026-10-26)

- **Rulings.** **Apply** a reversible recommendation (copy, layout, spacing, ordering, a default, a small UX choice inside an approved design) and log `APPLY — veto on PR #N` in §7 and the PR body. **Park** the story for product scope, an unspecced contract/schema/migration change, permissions/roles, anything destructive or irreversible, security posture or an external message: log `WAIT` + question + recommendation in §7, take the next item.
- **Merges.** Green PRs auto-merge (squash) as by day. Prod pulls are the operator's — never trigger Watchtower. **Infra never merges overnight**: `rl-infra/**`, `Dockerfile*`, `nginx/**`, `docker-entrypoint*` PRs open with auto-merge OFF and go to the morning batch.
- **Never overnight:** send messages/emails/posts as the operator, destroy data other than this night's own fleet envs, force-push, change settings/permissions, touch prod, delete in Linear, run a full fleet Playwright suite.
- **No idle turns, no Lead polling.** PR waits = one `scripts/pr-watch.sh <prs>` with `run_in_background`, never a watcher lane; fleet waits = the one ops lane that replies once. All RUN work blocked → stretch list, then spec-only work, then backlog investigation (reproduce-first for flakes).
- **Red is investigated, not retried.** A root-cause lane per red gate/CI run; three failed attempts on one story → park it with the evidence.
- **Envs:** destroy a story's env once its work is done and every plan step is ruled. An env holding an `OPERATOR` step that needs the operator's own account or a real device stays (recreate ~2 h before death if still open at wind-down). A **design/product** `OPERATOR` step answerable from screenshots never holds an env (ruling 2026-11-23): save its screens to `brief-media/`, put the question in §7 and the morning questions, log the step ruled-from-screens, destroy the env.

## Phase B — run the night

- Work the waves with the `/lead` §4 pipeline. At every seam (PR opened, gate done, merged or parked) append `HH:MMZ — <story>: <what happened> (PR/commit/task id)` to §6 and keep `CURRENT-STATE.md` current. After each merge: `/lead` §4 step 9 close-out.
- **Screens for the morning brief (ruling 2026-11-08):** every story with a visible surface leaves its screenshots and one flow GIF in `planning-artifacts/brief-media/YYYY-MM-DD/ROK-XXXX/` (MAIN checkout, absolute path) BEFORE its env is destroyed — verify briefs name the folder; no verify lane → a short Sonnet capture lane; check the folder at close-out. Names, frames and the ffmpeg line: runbook → "Screens for the morning brief".
- Re-rank when reality diverges; note the change and reason in §6.

### Self-relay (context)

Sum `usage` from this session's transcript under `~/.claude/projects/`; at the first seam past **~300k**:

1. Finish the turn's bookkeeping; **spawn nothing new**; wait for running lanes to report (never forward a lane's report to another Lead). Only a long fleet task tracked by task id keeps going — note the id for `rl_task_status`. The new Lead restarts any `pr-watch.sh` from the handover's PR list.
2. Write `planning-artifacts/LEAD-HANDOVER-YYYY-MM-DD-overnight-N.md` (≤60 lines: in flight with task ids, worktrees, slots/envs, what's next, traps hit) and update §6/§7 and `CURRENT-STATE.md`.
3. `SendMessage` the lowest unused standby (`to: "local_…"`, id from §6): `RELAY: you are relay N — run /overnight --resume planning-artifacts/NIGHT-PLAN-YYYY-MM-DD.md, handover planning-artifacts/LEAD-HANDOVER-YYYY-MM-DD-overnight-N.md`. Confirm it sent; on failure retry once, then the next standby. Chain used up → continue here to ~450k, write the handover, stop.
4. Log `HH:MMZ — relayed to standby N (<session link>)` in §6 and stop — no further tool calls except acknowledging lanes already running.

**Standby chain:** a Lead cannot `start_session` on an agent-driven turn, so the 10 standbys are started in Phase A on the operator's turn and relays go by `SendMessage` only, never `start_session`. Session parameters, the standby brief and morning clean-up (archive unused standbys only on the operator's yes): runbook → "Standby chain".

### Wind-down (wake − 45 min)

Start no lanes. Let running lanes finish or checkpoint (WIP commits + handover files). Then Phase C.

## Phase C — what the operator wakes up to

1. **`CURRENT-STATE.md`** (main checkout, ≤80 lines, checklist first): shipped overnight (PR links), open PRs + state, parked stories + why, envs still up + death times, ruling batch count.
2. **Morning brief = a slide deck that SHOWS the screens (ruling 2026-11-08):** Slides artifact with the `brief-media/` screenshots and flow GIFs as assets — night summary, one slide per shipped/PR-open story, one per waiting ruling, test plans with QR codes for phone/OPERATOR steps, parked items; page fallback if Slides is unavailable. Link at the top of `CURRENT-STATE.md`. Exact recipe: runbook → "Morning brief slide deck".
3. **`planning-artifacts/MORNING-QUESTIONS-YYYY-MM-DD.md`:** the §7 batch as `AskUserQuestion` payloads (≤4 per block, context inside, recommendation first and labelled, mockup path, APPLY = veto vs WAIT = blocking). On the operator's first "go"/"morning"/"I'm up", run those blocks first, then record the answers per `/lead` (spec + Linear; the inbox item is already ruled in the dashboard).
4. `rl_release` this night's claims (preserve envs with an open OPERATOR step); end with a ≤10-line chat summary pointing at the artifact.

## Resume (`--resume <plan>`)

`/lead` §1 boot, then read the NIGHT-PLAN (§2, §6, §7), the newest `LEAD-HANDOVER-*-overnight-*.md` and the `project_overnight_*` memory (your authorisation). Read in-flight task ids with `rl_task_status` before deciding anything. Don't re-plan or re-ask; continue from §6 under the standing rules. Log `HH:MMZ — resumed (relay N)` in §6.
