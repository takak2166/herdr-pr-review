#!/bin/sh
# The pull request's head commit as plain files, for tools that read a folder (gopls, Claude Code):
#   tree.sh <clone> <sha>
# Prints the folder. The files are taken out of the clone's git objects into a cache folder
# (~/Library/Caches/herdr-pr-review/trees/<sha>); the clone itself is only read. The five most
# recently used trees are kept. Exits 1 when the commit can't be taken out.
set -u
clone=$1 sha=$2
cache="$HOME/Library/Caches/herdr-pr-review"
tree="$cache/trees/$sha"
mkdir -p "$cache/trees" || exit 1
if [ ! -f "$tree/.complete" ]; then
  # Two runs may take out the same commit at once: each into a folder of its own, and the first one done counts.
  part="$tree.$$.part"
  # A folder without the mark is what a removal cut short left.
  [ -d "$tree" ] && [ ! -f "$tree/.complete" ] && rm -rf "$tree"
  mkdir -p "$part" || exit 1
  git -C "$clone" archive "$sha" | tar -x -C "$part" || { rm -rf "$part"; exit 1; }
  touch "$part/.complete" || exit 1
  # rename(2) refuses a folder that is there already (mv would move into it).
  perl -e 'rename($ARGV[0], $ARGV[1]) or exit 1' "$part" "$tree" || rm -rf "$part"
  [ -f "$tree/.complete" ] || exit 1
fi
touch "$tree"
# What a stopped run left behind goes, and older trees do: each is a whole checkout.
find "$cache/trees" -maxdepth 1 -name '*.part' -mmin +60 -exec rm -rf {} +
ls -1t "$cache/trees" | grep -v '\.part$' | tail -n +6 | while read -r old; do rm -rf "$cache/trees/$old"; done
printf '%s\n' "$tree"
