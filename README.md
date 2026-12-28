# herdr-pr-review

A [Herdr](https://herdr.dev) layout for reviewing GitHub pull requests. [日本語](README.ja.md)

- Your pull requests and review requests, on github.com and on a company's own GitHub (`<name>.ghe.com`), grouped by what to do next: To review, To fix, Waiting, Watching
- The diff file by file, from a folder tree (tests and generated files grouped after the code), with syntax colors (unified or split) and the words a changed line changed marked as GitHub marks them, the lines hidden around a change shown 20 at a time with a press, and GitHub's Viewed marks; when the pull request is pushed to while you read, a line above the diff says so and loads the new one with a press
- One commit at a time, or only what changed since your last review; what you comment there goes on the pull request's own lines
- Review before there is a pull request: the `Local` tab lists the branches on your Mac that moved in the last two weeks. One is read in the same screen, uncommitted changes and new files included, and your comments go to a coding agent that fixes them in its folder; then look at only what changed since
- Line and multi-line comments and replies, drafted locally (a half-written one is kept when you move on, and a draft follows its line when a push moves it) and submitted as one review, or a reply sent on its own at once; a thread is resolved, or reopened, with a press, and resolved ones stay folded until clicked; comments on outdated lines and on lines the diff leaves out shown at the end of their file, those on the whole file at its top; each with its writer's GitHub picture; copy a draft, or all of them, with its file and line
- Go tests as a list of cases: those the pull request adds, changes (with the fields that changed) and removes, the functions it changes whose tests it leaves as they were, and every test of the repository with a search; press a case to go to its lines
- A preview of Markdown files: press a block (heading, paragraph, list item, table, quote, code) to comment on its lines, or press a comment to jump to its lines; changed lines marked at the left (added, rewritten, deleted), with the lines before and after, changed words marked, on the mark; code fences colored by language; Mermaid diagrams drawn as SVG, enlarged with a click and dragged about
- The definition of a name as a card when the pointer rests on it, in the diff and the code view: for Go, what gopls says (the declaration by type, its doc comment, its pkg.go.dev page; read as soon as a Go pull request opens, so the first one answers at once), otherwise the definition found by name, with a press to open it
- A code view of the head commit: go to definition (F12; on a gRPC call, the service's method that answers it; on an interface's method, its implementation), find uses (Shift+F12; for Go by type with gopls, across gRPC services), blame of the current line, search (Cmd+F or Ctrl+F), text selection, a second column side by side (Cmd+click a file)
- Research: a coding agent (Claude Code, Codex or Cursor) reads the pull request first and points at code that disagrees with the description, a design document or ADR (also one the description links to in another repository), and at choices whose reason is written nowhere, each ranked must, should or nit; a click turns one into a line-comment draft (on your own pull request, a note of what to explain, or a comment ready to post pointing reviewers at what a design document or ADR explains); copy one or all, each with its file and line
- `Details` shows the description with its uploaded pictures (screenshots in a Before / After table too) where they are written; a press opens one in the Mac's viewer
- Your own pull requests: `Merge` from the review screen (squash where the repository allows it; a GitHub stack with `gh stack merge` from the bottom up), and `Run CI again` for the failed jobs of failed GitHub Actions runs
- Ask a coding agent (Claude Code, Codex, Cursor or another Herdr knows) about the pull request in a pane on the right, or about the lines you select in the diff or the code, sent with their file and line numbers; the agent is picked at the list's foot
- English and Japanese (follows the Mac's language; switchable)

![PR Review](preview.png)

## Install

Ask Herdr's agent, naming a version (a git tag; see [CHANGELOG.md](CHANGELOG.md)):

```
Add the layout from github.com/takak2166/herdr-pr-review at tag v0.15.0
```

It copies the files and merges the keys as Herdr's guide says. By hand: copy `layouts/pr-review.json` and `mods/pr-review/` from the tag to the same places under `~/.config/herdr-app/`, merge `keys.json` into yours, then switch with `ctrl-shift-l` (or `layout.switch {name: "pr-review"}`).

## Updating

Herdr has no package manager: a layout is files in `~/.config/herdr-app/`, and nothing records which version you have. When you install, write the tag down (or see `CHANGELOG.md` in the version you copied).

Herdr's guide tells an agent never to overwrite a name that is taken, so asking it to "add" the layout again makes a second copy (`pr-review-2`). Say that it is an update instead:

```
Update the herdr-pr-review layout to tag v0.15.0 from github.com/takak2166/herdr-pr-review.
Replace mods/pr-review/ and layouts/pr-review.json in place (overwriting is fine),
and merge any new keys from its keys.json.
```

By hand: replace `mods/pr-review/` and `layouts/pr-review.json` with the new version's, and merge new entries of `keys.json`. Your drafts, Viewed marks (on GitHub), widths and language are kept: they are not in these files. `data/pr-review/config.json` is yours and is never part of an update.

## Requirements

- macOS
- `gh`, logged in to each GitHub you review on (lists, diffs, Viewed marks and reviews go through it). To read more than github.com, `gh` 2.81 or later
- A clone of each repository at `~/ghq/<host>/<owner>/<repo>` (`github.com` or `<name>.ghe.com`) for the code view, definitions, uses and blame (the diff works without one)
- Optional: `gopls` and `go`, to find Go definitions and uses by type and to show a name's definition on hover (a word search is used otherwise). `go` also builds a small helper the first time (`mods/pr-review/lsp/main.go`, standard library only) that keeps gopls sessions open, so lookups after the first take well under a second. `Tests` needs `go` too: it reads the cases with a small reader (`mods/pr-review/testcases/main.go`, standard library only), built the first time
- Optional: the `gh stack` extension, to merge a pull request in a GitHub stack (with every unmerged one below it)
- A coding agent for the right pane and the research: `claude` (Claude Code), `codex` (Codex) or `agent` (Cursor) for both, or another agent Herdr knows for the right pane. Claude Code researches with Opus at high effort by default, Codex and Cursor with their own settings; a run reads much of the repository and can take a large share of your usage (see below to choose another model)
- Optional: Google Chrome, Node.js 22 or later, and a copy of Mermaid, to draw Mermaid diagrams in the Markdown preview (without them the diagram's code is shown). Mermaid is fetched once from npm; diagrams are drawn locally and sent nowhere:

  ```sh
  d=~/.config/herdr-app/data/pr-review/mermaid; mkdir -p "$d" && cd "$(mktemp -d)" \
    && npm install --no-audit --no-fund mermaid@11 && cp node_modules/mermaid/dist/mermaid.min.js "$d/"
  ```

## Keys

| Key | Does |
|---|---|
| F12 | Go to the highlighted name's definition |
| Shift+F12 | Go to its uses (again: the next one) |
| Ctrl+- / Ctrl+Shift+- | Back / forward |
| Cmd+Shift+C | Switch between the code and the diff |
| Cmd+F / Ctrl+F | Search the file shown |
| Cmd+click a file (code view) | Open it in a second column on the right |
| Cmd+Enter | Save the comment being written (Enter starts a new line) |
| Cmd+C | Copy the selected text (diff, code view or Markdown preview) |
| F7 / Shift+F7 (Alt+F5 / Alt+Shift+F5) | Next / previous change in the file |
| F8 / Shift+F8 | Next / previous research finding, across files |
| Alt+F9 / Alt+Shift+F9 | Next / previous comment |
| Cmd+Shift+J / Cmd+Shift+K | Next / previous file |
| Cmd+Shift+↓ / Cmd+Shift+↑ | Next / previous pull request |
| Cmd+Shift+V | Mark the file Viewed |
| Cmd+Shift+U | Split or unified |
| Cmd+Shift+R | Research (again: show or hide it) |
| Cmd+Shift+O | Details |
| Cmd+Shift+S | Submit review |
| Cmd+Shift+B | Fold the list to a rail, or open it |
| Cmd+R | Load the pull request again |

The changes, findings and comments keys are Cursor's (VS Code's) own. Buttons and tooltips show their key, and the `Keys` chip in the file's bar lists them all.

These commands have no key until you give them one in `keys.json`:

| Command | Does |
|---|---|
| `pr-review.next-commit` / `pr-review.prev-commit` | Next / previous commit's changes |
| `pr-review.since-review` | What changed since your last review (again: the whole pull request) |
| `pr-review.ask-lines` | Ask the agent about the selected lines |

## Your own tabs and questions

`~/.config/herdr-app/data/pr-review/config.json` (see [config.example.json](config.example.json)):

```json
{
  "tabs": [{ "name": "Team", "query": "repo:owner/name", "alert": true }],
  "prompts": [{ "label": "Security", "ask": "Look for security problems in this pull request." }],
  "research": { "claude": { "model": "sonnet", "effort": "medium" }, "codex": { "effort": "high" },
    "cursor": { "models": [{ "label": "Grok", "model": "grok-4.7[reasoning_effort=xhigh]" }, { "label": "Gemini", "model": "gemini-4-carbon-high" }] } }
}
```

A tab's query is a GitHub search (`is:pr is:open` is added). With `alert`, the review screen counts the tab's pull requests that are someone else's, ready for review and reviewed by no person yet, and shares the count as `pr-review.alert`, for another mod (a tab bar) to show. Your prompts replace the two built-in questions (Review, Diagram). `research.<agent>` sets the model and effort that agent researches with: `claude` (default `opus` and `high`; effort `low`, `medium`, `high`, `xhigh` or `max`; `research.model` and `research.effort` still set Claude Code's), `codex` (default: `~/.codex/config.toml`'s; effort `minimal` to `xhigh`) and `cursor` (default: the model last picked in Cursor's CLI; no effort, a model such as `grok-4.7[reasoning_effort=xhigh]` carries it). With `models` listing two or more (a model, or `{ "label", "model" }` for a shorter name), the one picked shows after the agent's name at the list's foot and a click changes it; it is used for research and for the right pane. Run `pr-review.config` (or restart) after editing.

## Filtering the list

The filter box matches title, number, repository and author, and understands `review:required` / `approved` / `changes`, `is:draft`, `ci:failing` / `passing`, `author:<login>`, `repo:<name>`.

How it is built: [RECIPE.md](RECIPE.md).

## Contributing and license

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). [MIT License](LICENSE).
