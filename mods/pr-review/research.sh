#!/bin/sh
# A coding agent reads a pull request ahead of the review (research.js writes the request):
#   research.sh <agent> <clone> <sha> <request-file> <json-schema-file> <model> <effort>
# <agent> is claude (Claude Code), codex (Codex) or cursor (Cursor's agent); an empty <model> or
# <effort> leaves the agent's own setting. Prints the agent's answer as it gives it:
#   claude  `claude -p --output-format json`: the findings are its `structured_output`
#   codex   its last message, JSON that holds to the schema (`codex exec --output-schema`)
#   cursor  `agent -p --output-format stream-json`: one event a line; the first (`init`) names the
#           model, the last (`result`) holds the findings as JSON in its text (the request asks for
#           them so; Cursor takes no schema)
# It runs in the head commit's files (tree.sh), only reading: Claude Code with only the tools that
# read (Read, Grep, Glob), Codex in its read-only sandbox, Cursor in its read-only ask mode. Nothing
# is written in the folder. Exits 2 when the agent isn't installed, 1 when the commit can't be taken
# out; otherwise as the agent exits.
set -u
agent=$1 clone=$2 sha=$3 request=$4 schema=$5 model=$6 effort=$7
case "$agent" in
  (claude) bin=claude ;;
  (codex) bin=codex ;;
  (cursor) bin=agent ;;
  (*) echo "research.sh: no such agent: $agent" >&2; exit 1 ;;
esac
# Run from the app, PATH may lack where the agent is: the person's login shell knows, so its PATH
# is borrowed then (as gopls-refs.sh does).
if ! command -v "$bin" >/dev/null 2>&1; then
  login=$(dscl . -read "/Users/$(id -un)" UserShell 2>/dev/null | awk '{print $2}')
  case "$login" in
    (*fish) more=$("$login" -lc 'string join : $PATH' 2>/dev/null) ;;
    (?*) more=$("$login" -lc 'printf %s "$PATH"' 2>/dev/null) ;;
    (*) more="" ;;
  esac
  PATH="$PATH:$more:$HOME/.local/bin"
  export PATH
fi
# Cursor's agent was called cursor-agent before.
if [ "$agent" = cursor ] && ! command -v agent >/dev/null 2>&1 && command -v cursor-agent >/dev/null 2>&1; then bin=cursor-agent; fi
command -v "$bin" >/dev/null 2>&1 || exit 2
tree=$(sh "$(dirname "$0")/tree.sh" "$clone" "$sha") || exit 1
cd "$tree" || exit 1
case "$agent" in
  (claude)
    exec claude -p --model "${model:-opus}" --effort "${effort:-high}" --output-format json --json-schema "$(cat "$schema")" --tools Read,Grep,Glob --no-session-persistence < "$request" ;;
  (codex)
    # The last message goes to a file of its own: what Codex prints along the way is not the answer.
    last="$schema.last"
    rm -f "$last"
    set -- exec --sandbox read-only --ephemeral --skip-git-repo-check -C "$tree" --output-schema "$schema" -o "$last" --color never
    [ -n "$model" ] && set -- "$@" -m "$model"
    [ -n "$effort" ] && set -- "$@" -c "model_reasoning_effort=\"$effort\""
    codex "$@" - < "$request" >/dev/null || { code=$?; rm -f "$last"; exit $code; }
    cat "$last"
    rm -f "$last" ;;
  (cursor)
    set -- -p --output-format stream-json --mode ask --trust --workspace "$tree"
    [ -n "$model" ] && set -- "$@" --model "$model"
    exec "$bin" "$@" < "$request" ;;
esac
