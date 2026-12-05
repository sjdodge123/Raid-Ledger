# shellcheck shell=bash
# Rebase bot (.github/workflows/dependabot-rebase-on-main.yml): merge main into
# a DIRTY PR whose ONLY conflict is TECH-DEBT-BACKLOG.md.
#
# Why: .gitattributes marks that append-only file `merge=union`, but GitHub
# ignores merge drivers, so a PR that appended it while main also appended
# shows DIRTY although a local union merge is clean, and update-branch refuses
# it. `union` is a git built-in driver (no merge.*.driver config needed).
#
# Sourced, never executed. The workflow fetches this file from GITHUB_SHA
# (never a PR head) and runs it against a bare clone: no PR file is checked
# out or executed. Attributes are pinned in $GIT_DIR/info/attributes, which
# outranks every in-tree .gitattributes, so a PR cannot widen union (or swap
# in another driver) for any other path.
#
# Union keeps both sides of an edited line: if the PR and main both edit the
# same entry (e.g. one strikes it through as FIXED), the result holds both
# versions and nobody reviews it. The .gitattributes policy accepts that.
#
# Offline test: scripts/test/rebase-union-backlog.test.sh.

UNION_BACKLOG_PATH='TECH-DEBT-BACKLOG.md'
# Pass 2's pinned attributes: text everywhere, union for the ROOT backlog only
# (leading `/` anchors the pattern). Widening this is caught by the test.
UNION_BACKLOG_PASS2_ATTRS="* merge=text
/$UNION_BACKLOG_PATH merge=union"

# backlog_union_verdict: stdin = conflicted paths, one per line (duplicates
# allowed). Prints `union` (only the backlog conflicts), `clean` (nothing
# conflicts) or `other` (any other path conflicts).
backlog_union_verdict() {
  local paths
  paths=$(grep -v '^$' | sort -u)
  if [ -z "$paths" ]; then echo clean
  elif [ "$paths" = "$UNION_BACKLOG_PATH" ]; then echo union
  else echo other; fi
}

# _ub_merge_tree <git-dir> <attributes> <ours> <theirs>: pins the attributes,
# then prints `git merge-tree` output (tree id, then conflicted paths).
# Returns merge-tree's status: 0 clean, 1 conflicts, anything else an error.
_ub_merge_tree() {
  mkdir -p "$1/info" && printf '%s\n' "$2" > "$1/info/attributes" || return 3
  git --git-dir="$1" merge-tree --write-tree --name-only --no-messages "$3" "$4"
}

# union_merge_backlog <git-dir> <pr-head-sha> <main-sha> <message>
# Both commits must already be in <git-dir>. Returns:
#   0  backlog-only conflict, union-merged: prints the new merge commit
#      (parents: PR head, then main) — push it to the PR branch.
#   1  another path conflicts (or the backlog conflict is not union-resolvable,
#      e.g. modify/delete): prints the conflicted paths. Leave the PR alone.
#   2  nothing conflicts: not a backlog-only DIRTY (stale state); leave it.
#   3  git error.
union_merge_backlog() {
  local gd=$1 head=$2 main=$3 msg=$4 out rc paths tree
  # merge-tree also exits 1 on an unknown rev, so check both commits first.
  git --git-dir="$gd" cat-file -e "$head^{commit}" 2>/dev/null \
    && git --git-dir="$gd" cat-file -e "$main^{commit}" 2>/dev/null || return 3
  # Pass 1, the plain text driver everywhere: what GitHub sees.
  out=$(_ub_merge_tree "$gd" '* merge=text' "$head" "$main"); rc=$?
  [ "$rc" -le 1 ] || return 3
  paths=$(sed '1d' <<<"$out" | grep -v '^$' | sort -u)
  case $(backlog_union_verdict <<<"$paths") in
    clean) return 2 ;;
    other) printf '%s\n' "$paths"; return 1 ;;
  esac
  # Pass 2, union for the backlog only. Must now merge cleanly.
  out=$(_ub_merge_tree "$gd" "$UNION_BACKLOG_PASS2_ATTRS" "$head" "$main"); rc=$?
  if [ "$rc" -eq 1 ]; then sed '1d' <<<"$out" | grep -v '^$' | sort -u; return 1; fi
  [ "$rc" -eq 0 ] || return 3
  tree=$(head -n1 <<<"$out")
  [[ "$tree" =~ ^[0-9a-f]{40,64}$ ]] || return 3
  git --git-dir="$gd" -c user.name='raid-ledger-rebase-bot' \
      -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
      commit-tree "$tree" -p "$head" -p "$main" -m "$msg" || return 3
}
