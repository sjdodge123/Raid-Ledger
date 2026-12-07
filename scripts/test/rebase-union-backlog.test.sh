#!/usr/bin/env bash
# Offline test for .github/scripts/union-merge-backlog.sh — the rebase bot's
# backlog-only DIRTY handling (.github/workflows/dependabot-rebase-on-main.yml).
# Real git on throwaway local repos; no network, no gh.
# Run: bash scripts/test/rebase-union-backlog.test.sh (also run by scripts/test/run-all.sh)
set -uo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=SCRIPTDIR/../../.github/scripts/union-merge-backlog.sh
source "$DIR/../../.github/scripts/union-merge-backlog.sh"
fails=0
eq() { # $1 = label, $2 = expected, $3 = actual
  if [ "$2" == "$3" ]; then echo "ok   $1"
  else echo "FAIL $1"; echo "     expected: $2"; echo "     actual:   $3"; fails=$((fails + 1)); fi
}

# --- verdict (pure) ---
eq "verdict: only the backlog conflicts -> union" "union" "$(printf 'TECH-DEBT-BACKLOG.md\nTECH-DEBT-BACKLOG.md\n' | backlog_union_verdict)"
eq "verdict: nothing conflicts -> clean" "clean" "$(printf '' | backlog_union_verdict)"
eq "verdict: another path conflicts -> other" "other" "$(printf 'TECH-DEBT-BACKLOG.md\napi/x.ts\n' | backlog_union_verdict)"
eq "verdict: a lookalike path is not the backlog" "other" "$(printf 'docs/TECH-DEBT-BACKLOG.md\n' | backlog_union_verdict)"

# --- union_merge_backlog on real repos ---
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
g() { git -C "$tmp/w" -c user.name=t -c user.email=t@example.invalid "$@"; }
git init -q -b main "$tmp/w"
printf 'TECH-DEBT-BACKLOG.md merge=union\n' > "$tmp/w/.gitattributes"
printf '# Backlog\n- base entry\n' > "$tmp/w/TECH-DEBT-BACKLOG.md"
printf 'line one\nline two\n' > "$tmp/w/src.txt"
g add -A && g commit -qm base
# git < 2.38 has no `merge-tree --write-tree` (the fleet runner image ships
# 2.34): the merge cases cannot run there, so skip loudly instead of failing.
if ! git -C "$tmp/w" merge-tree --write-tree HEAD HEAD >/dev/null 2>&1; then
  echo "SKIP rebase-union-backlog merge cases: $(git --version) has no merge-tree --write-tree (needs >= 2.38)"
  if [ "$fails" -eq 0 ]; then exit 0; else exit 1; fi
fi
branch() { # $1 = name; stdin = shell run in the work tree on top of base
  g checkout -q -b "$1" "$(cat "$tmp/base")"
  (cd "$tmp/w" && bash -e) && g add -A && g commit -qm "$1" && g rev-parse HEAD
}
g rev-parse HEAD > "$tmp/base"
pr_backlog=$(branch pr-backlog <<<"printf -- '- pr entry\n' >> TECH-DEBT-BACKLOG.md")
pr_other=$(branch pr-other <<<"printf -- '- pr entry\n' >> TECH-DEBT-BACKLOG.md; printf 'line one (pr)\nline two\n' > src.txt")
pr_widen=$(branch pr-widen <<<"printf '* merge=union\n' > .gitattributes; printf 'line one (pr)\nline two\n' > src.txt")
pr_clean=$(branch pr-clean <<<"printf 'new\n' > other.txt")
pr_delete=$(branch pr-delete <<<"git rm -q TECH-DEBT-BACKLOG.md")
g checkout -q main
printf -- '- main entry\n' >> "$tmp/w/TECH-DEBT-BACKLOG.md"
printf 'line one (main)\nline two\n' > "$tmp/w/src.txt"
g add -A && g commit -qm main-moved
main=$(g rev-parse HEAD)
git clone -q --bare "$tmp/w" "$tmp/bot.git"
gd="$tmp/bot.git"

out=$(union_merge_backlog "$gd" "$pr_backlog" "$main" "Merge main" 2>&1); rc=$?
eq "backlog-only conflict -> rc 0" "0" "$rc"
eq "merge commit parents are the PR head then main" "$pr_backlog $main" \
   "$(git --git-dir="$gd" rev-list --parents -n1 "$out" 2>/dev/null | cut -d' ' -f2-)"
eq "union keeps both appended entries" "$(printf '# Backlog\n- base entry\n- pr entry\n- main entry')" \
   "$(git --git-dir="$gd" show "$out:TECH-DEBT-BACKLOG.md" 2>/dev/null)"
eq "main's change to another file is merged in" "line one (main)" \
   "$(git --git-dir="$gd" show "$out:src.txt" 2>/dev/null | head -1)"
eq "merge commit message" "Merge main" "$(git --git-dir="$gd" log -1 --format=%s "$out" 2>/dev/null)"

out=$(union_merge_backlog "$gd" "$pr_other" "$main" "Merge main" 2>/dev/null); rc=$?
eq "another path conflicts too -> rc 1" "1" "$rc"
eq "... and the conflicting paths are printed" "$(printf 'TECH-DEBT-BACKLOG.md\nsrc.txt')" "$out"

# Pass 2's pinned attributes give union to the backlog ONLY: run alone on a PR
# whose other conflict (src.txt) union could resolve, src.txt still conflicts.
# Fails if UNION_BACKLOG_PASS2_ATTRS is ever widened (e.g. '* merge=union').
out=$(_ub_merge_tree "$gd" "${UNION_BACKLOG_PASS2_ATTRS:-}" "$pr_other" "$main" 2>/dev/null); rc=$?
eq "pass-2 attributes alone leave src.txt conflicted -> merge-tree rc 1" "1" "$rc"
eq "... src.txt is listed as conflicted" "src.txt" "$(sed '1d' <<<"$out" | grep -xF src.txt)"
eq "pass-2 attributes are unset-safe (non-empty)" "1" "$([ -n "${UNION_BACKLOG_PASS2_ATTRS:-}" ] && echo 1)"

# The PR's own .gitattributes must not widen union to other files, even when
# git reads attributes from the PR tree (attr.tree).
out=$(git --git-dir="$gd" config attr.tree "$pr_widen"; union_merge_backlog "$gd" "$pr_widen" "$main" "Merge main" 2>/dev/null); rc=$?
git --git-dir="$gd" config --unset attr.tree
eq "PR .gitattributes '* merge=union' cannot union-resolve src.txt -> rc 1" "1" "$rc"
eq "... src.txt reported" "src.txt" "$out"

union_merge_backlog "$gd" "$pr_clean" "$main" "Merge main" >/dev/null 2>&1; rc=$?
eq "no conflict at all -> rc 2 (not a backlog-only DIRTY)" "2" "$rc"

out=$(union_merge_backlog "$gd" "$pr_delete" "$main" "Merge main" 2>/dev/null); rc=$?
eq "backlog modify/delete conflict is not union-resolvable -> rc 1" "1" "$rc"

union_merge_backlog "$gd" "0000000000000000000000000000000000000000" "$main" "Merge main" >/dev/null 2>&1; rc=$?
eq "unknown commit -> rc 3" "3" "$rc"

echo
if [ "$fails" -eq 0 ]; then echo "rebase-union-backlog: all passed"; else echo "rebase-union-backlog: $fails failed"; exit 1; fi
