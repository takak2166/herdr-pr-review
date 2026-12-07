#!/bin/sh
# The cases of Go tests at one commit, as testcases/main.go reads them with go/ast:
#   testcases.sh <clone|-> <owner/name> <commit> [-all] [-names] [path...]
# With "-" for the clone, the files are read from GitHub (`gh`); `-all` (every test file) needs a
# clone. Prints testcases' JSON. The program is built into the cache folder the first time and
# whenever its source changes. Exits 2 when `go` isn't installed, 1 when reading fails.
set -u
src="$(cd "$(dirname "$0")" && pwd)/testcases/main.go"
clone=$1 repo=$2 rev=$3
shift 3
# Run from the app, PATH may lack Go: the person's login shell knows, so its PATH is borrowed then.
if ! command -v go >/dev/null 2>&1; then
  login=$(dscl . -read "/Users/$(id -un)" UserShell 2>/dev/null | awk '{print $2}')
  case "$login" in
    (*fish) more=$("$login" -lc 'string join : $PATH' 2>/dev/null) ;;
    (?*) more=$("$login" -lc 'printf %s "$PATH"' 2>/dev/null) ;;
    (*) more="" ;;
  esac
  PATH="$PATH:$more:/usr/local/go/bin"
  export PATH
fi
cache="$HOME/Library/Caches/herdr-pr-review"
hash=$(shasum "$src" | cut -c1-12)
bin="$cache/bin/testcases-$hash"
if [ ! -x "$bin" ]; then
  command -v go >/dev/null 2>&1 || exit 2
  mkdir -p "$cache/bin" || exit 1
  # Builds of an older source go; one being built at the same time (another list) is left alone.
  ls "$cache/bin" | grep '^testcases-' | grep -v "^testcases-$hash" | while read -r old; do rm -f "$cache/bin/$old"; done
  (cd "$(dirname "$src")" && go build -o "$bin.$$.part" main.go) >&2 && mv "$bin.$$.part" "$bin" || { rm -f "$bin.$$.part"; echo "testcases: could not build $src" >&2; exit 1; }
fi
if [ "$clone" = - ]; then exec "$bin" -repo "$repo" -rev "$rev" "$@"; fi
exec "$bin" -C "$clone" -rev "$rev" "$@"
