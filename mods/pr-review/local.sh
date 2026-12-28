#!/bin/sh
# Branches worked on here, before (or without) a pull request, for local.js:
#   local.sh list <folder>...   the worktrees moved in the last two weeks: those of the clones under ~/ghq,
#                               and of the repositories the folders are in; one line (`row`) each
#   local.sh row <folder>       one worktree, a line of tab-separated fields: folder, branch, base (a remote
#                               branch, or a commit), where it left the base, last commit, its time, the
#                               newest change not committed (0: none), how many files are not committed,
#                               how many commits are its own, origin's address, the last commit's title
#   local.sh snapshot <folder>  the folder as a commit: the last one, or, with changes not committed (files
#                               not added yet too), a commit of them on top of it. Nothing of the person's
#                               moves: the folder, its index and its branches stay as they are; the commit
#                               is one no branch leads to, the same one for as long as nothing changes.
set -u
export GIT_OPTIONAL_LOCKS=0
DAYS=14
case "$1" in
  (list)
    shift
    {
      for g in "$HOME"/ghq/*/*/*/.git; do [ -d "$g" ] && printf '%s\n' "$g"; done
      for d in "$@"; do git -C "$d" rev-parse --path-format=absolute --git-common-dir 2>/dev/null; done
    } | sort -u | while read -r g; do
      # The last line of its log says when a worktree last moved (made, committed to, switched). The file's own
      # time doesn't: git's housekeeping writes the logs anew.
      perl -e 'for (@ARGV) { open(my $f, "<", $_) or next; my $last = ""; while (my $l = <$f>) { $last = $l } print "$_\n" if $last =~ /> (\d+) [-+]\d{4}\t/ && $1 > time - '$DAYS' * 86400 }' \
        "$g/logs/HEAD" "$g"/worktrees/*/logs/HEAD | while read -r log; do
        at=${log%/logs/HEAD}
        if [ "$at" = "$g" ]; then printf '%s\n' "${g%/.git}"; else read -r to < "$at/gitdir" && printf '%s\n' "${to%/.git}"; fi
      done
    done | tr '\n' '\0' | xargs -0 -n1 -P4 sh "$0" row ;;
  (row)
    cd "$2" 2>/dev/null || exit 0
    head=$(git log -1 --format='%H	%cI' 2>/dev/null) || exit 0
    branch=$(git symbolic-ref -q --short HEAD)
    base=$(git symbolic-ref -q --short refs/remotes/origin/HEAD)
    for b in main master; do [ -z "$base" ] && git rev-parse -q --verify "refs/remotes/origin/$b" >/dev/null && base=origin/$b; done
    left=$( [ -n "$base" ] && git merge-base "$base" HEAD) || left=${head%%	*}
    # The names, null-separated, of what is changed or new.
    changed() { git status --porcelain -z --no-renames --untracked-files=all | perl -0ne 'print substr($_, 3)'; }
    count=$(changed | tr -dc '\0' | wc -c | tr -d ' ')
    newest=0
    [ "$count" -gt 0 ] && newest=$(changed | xargs -0 stat -f %m 2>/dev/null | sort -n | tail -1)
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$2" "$branch" "$base" "$left" "$head" "${newest:-0}" "$count" \
      "$(git rev-list --count "$left..HEAD")" "$(git remote get-url origin 2>/dev/null)" "$(git log -1 --format=%s | tr '\t' ' ')" ;;
  (snapshot)
    cd "$2" || exit 1
    head=$(git rev-parse HEAD) || exit 1
    if [ -z "$(git status --porcelain | head -1)" ]; then echo "$head"; exit 0; fi
    # On an index of its own, begun from the folder's, so that only what changed is read.
    own=$(git rev-parse --path-format=absolute --git-path index) tmp=$(mktemp -d) || exit 1
    trap 'rm -f "$tmp/index" "$tmp/index.lock"; rmdir "$tmp"' EXIT
    [ -f "$own" ] && { cp "$own" "$tmp/index" || exit 1; }
    export GIT_INDEX_FILE="$tmp/index"
    # At the last commit's time and by nobody: the same files always make the same commit.
    when=$(git log -1 --format=%cI) || exit 1
    export GIT_AUTHOR_NAME=- GIT_AUTHOR_EMAIL=- GIT_COMMITTER_NAME=- GIT_COMMITTER_EMAIL=- GIT_AUTHOR_DATE="$when" GIT_COMMITTER_DATE="$when"
    git add -A && tree=$(git write-tree) && echo "uncommitted" | git -c commit.gpgSign=false commit-tree "$tree" -p "$head" ;;
esac
