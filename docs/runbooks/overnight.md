# Overnight — reference detail

> Moved out of `.claude/skills/overnight/SKILL.md` on 2026-12-04 (ROK-2307) to cut what every overnight
> Lead loads at boot. **The rules stay in the skill**; this file holds the recipes it links to, verbatim.
> Not independent — do not add rules here.

## NIGHT-PLAN format (Phase A step 2)

2. **Draft `planning-artifacts/NIGHT-PLAN-YYYY-MM-DD.md`** in the MAIN checkout (format: `NIGHT-PLAN-2026-10-24.md`). Sections:
   - **Window:** start → operator wake time (ask in step 3 if unknown), and a wind-down mark at wake − 45 min.
   - **§1 Ranking:** every candidate with a verdict: **RUN to PR** / **RUN to gate** (no PR) / **spec + mockup only** / **DEFER**, and a one-line why. Candidates come from the live state, in sprint order (fix → tech-debt → small → feature unless the state files say otherwise). A story may be RUN only if nothing in it waits on a ruling the operator has not given tonight. Unruled design work = spec + mockup only (submitted with `rl_approval_submit`).
   - **§2 Waves:** hour-sized blocks × fleet slots. Respect: max 2 heavy fleet tasks, 1 image build, ONE Playwright tier, ONE verify lane at a time (they share the Browser pane), ≤4–6 dev lanes in parallel, Discord smokes serialised (shared guild).
   - **§3 Per-story lanes:** lane (model, turn budget) → gate tier → test plan yes/no → Discord smoke yes/no.
   - **§4 File-conflict guards:** which stories share files and in what order they go.
   - **§5 Stretch list:** what to pull in if the night runs ahead.
   - **§6 Progress** (empty; the night appends to it).
   - **§7 Morning batch** (empty; the night appends to it).

## Screens for the morning brief — capture recipe (Phase B)

- **Screens for the morning brief (operator ruling 2026-11-08).** Every story with a visible surface leaves its screens in `planning-artifacts/brief-media/YYYY-MM-DD/ROK-XXXX/` (MAIN checkout, absolute path; gitignored) BEFORE its env is destroyed — envs die and take the screens with them. Each `fleet-ui-verify` brief names that directory and asks for (a) the asserted-state screenshots it already takes (`<step>-<desktop|phone>-<dark|light>.png`) and (b) **one flow GIF**: the story's main flow as 4–10 frames at desktop `default-dark` (`flow-01.png`…), turned into `flow.gif` with `ffmpeg -y -framerate 1 -pattern_type glob -i 'flow-*.png' -vf "scale=960:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse" flow.gif`. A story with a surface but no verify lane (a cosmetic trivial fix, a ruling mockup) gets a short Sonnet capture lane (Browser pane, magic link) before close-out. A parked ruling's mockup is captured the same way into its own folder. Check the folder exists at close-out; destroying the env first loses it.

## Standby chain (workaround until the app lets a Lead start a session on its own turn)

The app refuses `start_session` on an agent-driven turn, so a Lead cannot start its own successor at 3 AM (2026-10-27: every self-started relay was refused). Workaround (operator, 2026-10-27 with 6, raised to **10** on 2026-10-28):

- **In Phase A, on the operator's turn** (any turn the operator's message started, before or at Go), start **10 standby Lead sessions** with `start_session`: `initiation: "user_asked"`, `context: "fresh"`, `cwd` = the main checkout, `use_worktree: false`, name `overnight-standby-1…10`, the Lead's own model (omit `model`). Brief: reply `standby N ready` and end the turn with no tool calls; on a `RELAY:` message, run `/overnight --resume <plan>` with the named handover; relay onward by `SendMessage` to the next standby, never by `start_session`; the last standby runs frugally to ~450k and stops. Background names the plan path and the `project_overnight_*` memory as the authorisation.
- Record every standby's `local_…` id in NIGHT-PLAN §6 (and in each handover) so any relay can find the next one.
- A relay reads the chain from §6, sends to the lowest unused standby, and logs it. Standbys never used by morning are left idle; the morning Lead offers to archive them (only on the operator's yes).
- Remove this section once the app lets an overnight Lead start its successor itself.

## Morning brief slide deck — recipe (Phase C step 2)

2. **Morning brief = a slide deck that SHOWS the screens (operator ruling 2026-11-08: "both", built into this skill).** `Artifact` `quickstart` `intent:"slides"` → create from the **Slides** type (`type_url` from the quickstart, `auto_open:"after_first_write"`), follow the type's instructions, and upload the media from `brief-media/YYYY-MM-DD/` as artifact assets (`asset:true`, `file_paths`, ≤25 per call). Slides, in order: (1) the night in one slide — shipped / open PRs / parked / rulings waiting counts, fleet state; (2) one slide per **shipped or PR-open story** — title, PR link, one-line what changed, its screenshots (desktop + phone, `default-dark` + `default-light`) and its **flow GIF** embedded; (3) one slide per **ruling waiting** (§7 WAIT/APPLY) — the question, the recommendation, the mockup/screenshot; (4) test plans with fleet dashboard links and QR codes for any phone/OPERATOR step (memory: tester links go to the operator as QR codes); (5) parked items and why. A story with no visible surface gets a text slide (what changed, evidence). If the Slides type is unavailable, fall back to a page (load `artifact-design`, icon `moon`) with the same sections and the GIFs inline. Put the link at the top of `CURRENT-STATE.md`.
