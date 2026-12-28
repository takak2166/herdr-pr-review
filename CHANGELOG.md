# Changelog

Versions follow [Semantic Versioning](https://semver.org/). Each version is a git tag (`v0.1.0`)
with a GitHub release. To update, see [Updating](README.md#updating).

## v0.16.0 — 2026-12-28

- Pull requests on a company's own GitHub (`<name>.ghe.com`) are in the lists beside github.com's, and are
  read, commented on and merged there. It takes `gh` 2.81 or later, signed in to that GitHub. Their clones
  are looked for at `~/ghq/<host>/<owner>/<repo>`.
- `Resolve` on a thread, and `Reopen` on a resolved one, in the diff and in the Markdown preview.
- `Commits` shows one commit's changes at a time, and `Since` what changed since your last review. Comments
  written there go on the pull request's own lines.
- `Ask` beside `Copy` on selected lines puts them in your next question to the agent, with their file and
  line numbers.
- The `Local` tab lists the branches on your Mac that moved in the last two weeks, to review before there is
  a pull request. Uncommitted changes and new files are included, and your folder stays as it is.
  `Hand to an agent` gives your comments to a coding agent that fixes them there; `Since` then shows what it
  changed.
- New commands, without a key until you give them one: `pr-review.next-commit`, `pr-review.prev-commit`,
  `pr-review.since-review` and `pr-review.ask-lines`.

## v0.15.0 — 2026-12-28

- Large diffs no longer freeze the screen: a long or minified file used to leave it at "loading", with
  no key working after that. A file of more than 10,000 rows is cut there and says that the rest is on
  GitHub.
- With another pane open beside the review, everything stays in reach. The header's buttons go under the
  title instead of off the edge, and the bars of the file, the search, the tests and the code view wrap.
- The diff and the Markdown preview stay readable there too: the side pane goes under the diff and the
  files over it, a split diff turns into one column, and the preview's comments go under the document.
  The line being read stays in place when the width changes.
- `Reload` brings the pull request on screen up to date as well: new replies, checks, and `Merged` or
  `Closed` in the header.
- `Open on GitHub` moved to the row with the pull request's number.
- Fix: the list of every test of a large repository no longer ends in a red error over an old screen.

## v0.14.0 — 2026-12-24

- Comments carry the GitHub picture of whoever wrote them, in the diff, the Markdown preview and
  `Details`.
- Comments on a file as a whole show before its lines, and those on unchanged lines the diff leaves
  out after them. Neither was shown before.
- A pull request opens at its newest commit, even when the list is minutes old. When it is pushed to
  while you read, a line above the diff says so and `Load it` opens the new diff at the same file.
- Drafts follow their line when a push moves it. What you wrote is no longer lost or mixed up around
  sending: the review's summary is kept per pull request, the comment still open goes with the review,
  what you write while it is being sent stays, and a reply that can't be sent is kept as a draft.
- In the code view, the next and previous file keys and Viewed work on the file on screen.
- Cmd+F works from the tests and the Markdown preview too: it goes to the diff and searches there.
- Research's `must` has the strongest color, a vivid red, and `should` is yellow. `should` used to
  stand out more.
- Failures are told where they matter: what could not be read stays on screen, GitHub's own reason is
  shown, and a review, edit or merge that fails after you moved to another pull request says so in a
  notification.
- `Ask` starts a new session when the earlier one's agent has exited, instead of typing the question
  into its shell.
- Fixes: long lines with Japanese and other wide characters scroll to their end; a missing newline at
  the end of a file no longer splits a changed line's two sides; added, deleted and renamed files are
  told apart in very large pull requests; a pane's width is kept when the drag ends over the diff; the
  answer to F12 or Shift+F12 no longer moves the screen after you went elsewhere; two lookups on the
  same commit no longer break each other.

## v0.13.0 — 2026-12-21

- The lines a diff hides around a change are shown with a press, 20 at a time as on GitHub: the
  hunk header reads `Show N lines above`, and a row after the last hunk shows the lines below. A gap
  of one line is shown at once.
- Keys as Cursor (VS Code) has them: F7 / Shift+F7 and Alt+F5 move through the changes, F8 / Shift+F8
  through research findings across files, Alt+F9 / Alt+Shift+F9 through comments. Cmd+Shift keys move
  through files (J / K) and pull requests (↓ / ↑), mark Viewed (V), switch split (U), research (R),
  open details (O), submit (S) and fold the list (B); Cmd+R loads again. Buttons and tooltips show
  their key, read from `keys.json`.
- A cleaner screen: one filled button (`Submit review`, or `Merge` on your own pull request),
  `Diff | Code | Tests` as one segmented control, header buttons in groups, smaller corners on
  buttons and inputs, readable line numbers and Viewed checkboxes, and finding colors by severity
  with an icon each. Finding cards have `Draft` and `Dismiss`; the header counts findings by severity.
- The list folds to a rail for more room (Cmd+Shift+B), and scrolls to the pull request picked.
- Next and previous pull request follow the list's order on screen.

## v0.12.0 — 2026-12-18

- A changed line marks the words that changed, as GitHub does: a removed line and the added line
  after it are compared word by word, and what differs gets a stronger red or green, in split and
  unified diffs alike, over the syntax colors. Two lines with little in common are left whole, the
  whole line being the change.

## v0.11.0 — 2026-12-17

- Resting the pointer on a name in the diff or the code view shows its definition in a card over the
  code, as an editor's hover does. For Go on a line of the head, gopls says what it is by type: the
  declaration (a struct with its fields), its doc comment and its page on pkg.go.dev, for the
  standard library and modules too. Elsewhere (other languages, deleted lines, gopls missing) the
  definition the search by name finds first is shown as code, with its place: a press opens it there
  and Ctrl+- comes back.
- A Go pull request is read by gopls as soon as it opens, in the background, so the first hover, F12
  or Shift+F12 answers at once instead of after the seconds a large module takes to load.
- `Details` shows the description's uploaded pictures where they are written, in a Before / After
  table too. GitHub serves them only to those signed in, so they were missing; they are read once
  with `gh api` into `data/pr-review/images/`.
- Your own pull requests can be merged from the review screen: `Merge` says how it would merge and
  what GitHub thinks of it, and merges on a second press (squash where the repository allows it; a
  GitHub stack with `gh stack merge`). `Run CI again` reruns the failed jobs of failed GitHub Actions runs.
- A tab in `config.json` with `"alert": true` counts its pull requests by other people that nobody has
  reviewed yet, shared as `pr-review.alert` for another mod to show.

## v0.10.1 — 2026-12-10

- Research keeps `must` for what goes wrong in ordinary use once merged. What goes wrong only under
  rare conditions (simultaneous actions, a screen left open across a day or month, more items than
  an API returns) is `should`, and nothing is `must` when the diff changes only documents. Problems
  already in code the pull request doesn't change are left out, unless its change makes them happen
  or reach further. Codex marked such findings `must`, so the ones that needed a look first were
  hard to find.

## v0.10.0 — 2026-12-08

- A line comment you wrote can be edited and deleted: `Edit` and `Delete` chips on its card in the
  diff, and `Edit` and `Delete` buttons beside it in the Markdown preview. `Delete` asks once more
  (the chip turns red) and then deletes the comment on GitHub; it can't be undone. `Edit` opens the
  comment in the comment box, and saving (⌘Enter) puts the new text on GitHub in its place (GitHub
  keeps the edit history). Either way the comments are read again from GitHub. Your comments are
  those of the login `gh` is signed in as.
- Another mod can open a pull request in the review screen: set the shared `pr-review.open` to
  `{ url, at: Date.now() }`. An ask under a minute old is picked on the review screen's next draw, so
  a reload doesn't open it again. A pull request that isn't in the lists, such as a merged one, is
  read on its own by its URL.
- Comments from GitHub have a blue card, so they stand apart from the code; they had the same grey
  as the lines around them. Wrapped comment text breaks a little earlier, and a closing mark
  (`。`, `、`, `」` and the like) stays at the end of its line instead of starting the next one.

## v0.9.0 — 2026-12-07

- A long diff draws as fast as a short one: only the rows on screen are drawn. A diff of up to 1,500
  rows was drawn whole, and a large one could be cut short while drawing. The `+` on each line, a drag
  across lines, text selection and the `Copy` chip on a card now work on every diff; a longer one had
  no selection and no chip.
- `Tests` in the header shows the pull request's Go tests as a list of cases rather than lines: the
  test functions and table cases it adds, changes and removes, file by file, read with go/ast before
  and after the pull request. A changed case lists the fields that changed; a function whose setup or
  checks changed is marked `Steps changed`; each function counts its cases named as succeeding and as
  failing (`ok:` / `err:`). `Changes without test changes` lists the functions the pull request
  changes whose tests (named for them, as `TestType_Method`, in the same folder) it leaves as they
  were. `All` lists every test of the head commit by folder, with a search box (this needs a clone),
  and `Cases` in a test file's bar lists that file's cases. Pressing a case goes to its lines in the
  diff, or to the code view when the pull request didn't touch it. It needs `go`.
- The Markdown preview marks what the pull request changed: a bar at a block's left, green over lines
  it added, blue over lines it rewrote, and a short red mark where it deleted lines. The pointer on a
  bar with blue or red shows the block's lines before and after, with the words that changed in a
  rewritten line marked.

## v0.8.0 — 2026-12-04

- Pressing a comment in the Markdown preview's list scrolls the preview to its lines, their block at
  the top. It only selected them, so a comment far down the file had to be found by hand.
- Comments on outdated lines (lines the pull request no longer has) show at the end of their file's diff
  and of the preview's comment list, each with the line it was written on, and can be answered there.
  They were only counted in `Details`, to be read on GitHub.
- A comment left half-written is kept as a draft when another line, file or pull request is opened.
  It was lost. Pressing the line the comment box is already open on keeps the box as it is.
- A reply to a review comment can be sent on its own, at once: `Send reply now` in the reply box (a
  second press sends). It is posted to its thread outside any review; saving still keeps it as a draft
  sent with the review.

## v0.7.3 — 2026-12-03

- The Markdown preview colors a code fence in a language the diff colors (```` ```bash ````, `ts`,
  `go`, `yaml`, `json`, `sql`, ...) with the diff's colors, in the code font, scrolling sideways when
  long. A bar over it shows its language and a `Copy` button that copies its code (its text can't be
  selected). Fences in other languages, or none, stay as before.

## v0.7.2 — 2026-12-03

- Cmd+C copies the text selected in the Markdown preview. It could be selected but not copied: the
  preview takes no keyboard focus, so Cmd+C went elsewhere.
- A draft comment can be copied with its file and line (`path:12`, or `path:10–14` for a range), to
  paste elsewhere: `Copy` on its card and in the comment box while editing it, and in the
  `Submit review` pane an icon on each draft and `Copy all`, which puts every draft under the pull
  request's title and URL, in file and line order.
- The Markdown preview shows a code fence indented under a list item (after a blank line) as code,
  as far in as the item. Its lines were read as plain text, so YAML comments turned into headings
  and its keys into list items.

## v0.7.1 — 2026-12-01

- Side by side, a line wraps inside its half again at a zoom above 1: the pane's width arrived in
  the window's (zoomed) pixels and each half wrapped too wide, cutting its lines at the right edge.
  Lines are also measured by the diff font's own character width (7.2px at 12px).

## v0.7.0 — 2026-11-30

- Shift+F12 on an RPC lists the service's own method again when its `pkg/<service>/adapter/` holds
  a single file (grep left the file name out, and the place was lost).
- F12 on a call through a generated gRPC client (`u.users.GetUser(...)`) opens the method that answers
  it, in the service's `pkg/<service>/adapter/`, instead of the generated `*_grpc.pb.go`. The
  generated definition stays in the candidate bar, labelled `生成コード`.
- F12 on a method of an interface (`s.usecase.GetUser(...)`) opens its implementation, the nearest
  first, leaving out mocks, tests and generated code; the other implementations and the interface's
  method stay in the candidate bar (`インターフェース`). gopls-lsp also asks gopls for
  implementations (`textDocument/implementation`).
- Research and Ask work with other coding agents. The agent's name at the list's foot switches
  between those installed (Herdr's `knownAgents()`): research runs headless with Claude Code, Codex
  (`codex exec`, read-only sandbox, `--output-schema`) or Cursor (`agent -p` in ask mode, the JSON
  read out of its answer), and Ask starts any agent Herdr knows. `config.json`'s `research.<agent>`
  holds each one's model and effort (`research.model` / `effort` stay Claude Code's). The buttons
  name the agent (`Codex に聞く`).
- Research records the model that answered when the agent was left to its own setting: Cursor's from
  the first event of its `stream-json` output, Codex's (and its effort) from `~/.codex/config.toml`.
  The research button's tip shows them (`Cursor · モデル: Grok 4.7 500K Extra High Fast`).
- An agent's model can be picked at the list's foot: `config.json`'s `research.<agent>.models` lists
  the choices (a model as the agent takes it, or `{ "label", "model" }`); with two or more, the one
  picked follows the agent's name and a click changes it. It is kept, and used for research and Ask
  (`--model` / `-m`).

## v0.6.0 — 2026-11-27

- Research reads the documents the description links to on GitHub (an ADR in another repository:
  `.md`, `.txt`, `.adoc`, `.rst` and the like, up to five, through `gh`), since Claude Code sees only
  the pull request's repository. A reason a design document or ADR gives counts as explained and is
  no longer asked for. The research button's tip says how many were read.
- On your own pull request, research also lists supplements (`補足`): choices the code and the
  description don't explain but a design document or ADR does. Each comes as a comment ready to post,
  citing the document's section, ranked as a nit and folded with them (`下調べ · nits · 補足`).
- While F12 or Shift+F12 waits for its answer (gopls can take seconds), the bar over the diff or the
  code is tinted in the accent color with a line pulsing along its bottom, and a spinner says what is
  awaited: the definition, the uses, or the file being read.

## v0.5.0 — 2026-11-27

- Research findings are ranked `must` (the code behaves wrongly once merged), `should` (it disagrees
  with what is written, or a reader is left to guess) or `nit` (nothing goes wrong if it stays):
  colored and headed by it, kept and copied most severe first, nits folded at first, the header
  button puts the musts left first (`下調べ must 2 · 0/7`), and a draft from a nit on someone else's
  pull request starts with the nits badge.
- The file tree badges each file that has findings left (not drafted or dismissed): how many,
  colored by the most severe (`must 1` in red).
- Test files (`_test.go`, `testdata/`, `.test.ts`, `.spec.js`, `test_*.py`, `_spec.rb`, `*Test.java`
  and others) are grouped under `Tests` in a tree of their own, after the code and before the
  generated files, not dimmed. Next and previous file go in the same order.

## v0.4.0 — 2026-11-26

- Research (`下調べ` in the header): Claude Code reads the pull request and points at code that
  disagrees with the description, a design document or ADR, and at choices whose reason is written
  nowhere, under their lines with their grounds. A click turns one into a line-comment draft (on your
  own pull request, a note of what to explain); drafted or dismissed ones fold. Runs Opus at high
  effort unless `config.json`'s `research` says otherwise; the answer is kept per head commit.
- Copy a finding, or all of them (`全部コピー`), as text with its file and line.

## v0.3.1 — 2026-11-25

### Fixed

- Enter in a line comment starts a new line instead of saving the draft; Cmd+Enter saves it.

## v0.3.0 — 2026-11-25

- Resolved threads are folded to one `Resolved` row, in the diff and in the preview's column; a
  click opens them.
- Go to definition (F12) for Go asks gopls first, so `u.x()` opens the method of `u`'s type. The
  word search, still the fallback, leaves out a function's own variables.
- gopls lookups go through a small helper (`lsp/main.go`, built with `go` the first time) that keeps
  gopls sessions open: after the first, a definition or the uses take well under a second instead
  of about three.
- The code view: Cmd+click a file to open it in a second column on the right. Each column keeps its
  own file, history, selection and search.
- Cmd+F opens the search, besides Ctrl+F (add `"cmd-f": "pr-review.find"` from `keys.json`).

### Fixed

- Files over 1,500 lines (a large `pb.go`) no longer show blank in the code view.

## v0.2.0 — 2026-11-24

- Markdown preview: `Preview` in the file bar draws a Markdown file block by block. Pressing a
  block opens a comment on its lines, drafted and submitted with the review like any other; the
  file's threads and drafts show on their blocks and in a column on the right.
- Mermaid diagrams in the preview, drawn locally as SVG with headless Chrome and a copy of Mermaid
  (optional; see Requirements). A click enlarges a diagram (1x to 4x), which can be dragged about.

## v0.1.0 — 2026-11-20

The first release.

- The list: `Review requests` and `My PRs` tabs (more from `config.json`), split into To review,
  To fix, Waiting and Watching; stacked pull requests under their base; a filter box with
  `review:`, `is:draft`, `ci:`, `author:`, `repo:` terms.
- The diff: one file at a time from a folder tree (generated files last), unified or split, syntax
  colors, GitHub's Viewed marks.
- Comments: line and multi-line comments (drag from a `+`), replies, review labels, all drafted
  locally and submitted as one review (Comment or Approve).
- The code view: go to definition (F12), find uses (Shift+F12; for Go by type with gopls, and across
  gRPC services), blame of the current line, search (Ctrl+F), text selection and copy.
- Ask Claude: built-in Review and Diagram questions (or yours from `config.json`) and a free input,
  in a Claude Code pane on the right.
- English and Japanese, following the Mac's language, switchable.
