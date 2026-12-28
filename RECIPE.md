# PR Review

A whole window for reviewing GitHub pull requests without leaving Herdr. Your review requests and
your own pull requests are grouped by what to do next; one pull request's diff is read file by
file from a folder tree, with syntax colors and GitHub's Viewed marks; line comments and replies are
drafted locally and submitted as one review, resolved threads folded until clicked; a code view of the head commit has go to definition
(F12), find uses (Shift+F12; for Go by type through gopls, and across gRPC services), blame of the
current line, search (Cmd+F) and text selection, and a second column with another file (Cmd+click); and a coding agent's session (Claude Code, Codex, Cursor, …) about the pull request
opens in a pane on the right. In English or Japanese.

![PR Review](preview.png)

## What you see

Left to right, all in the theme's colors (`canvas` behind, `surface` cards, `chrome` bars), 12px
UI text, the terminal font for code. Radii 4 / 8, a 4px grid, line icons.

1. **The list** (360px; 160–640, drag its edge, double-click for 360). Tabs `Review requests`
   (`review-requested:@me`), `My PRs` (`author:@me`) and `Local` (branches here), then any from `config.json`, each with its
   count. A filter box (hint drawn behind it while empty) and the order within groups (`Updated`,
   `Newest`, `Oldest`). A line: count, `Show/Hide N by bots`, the language switch, the agent switch (and its model's, when it has a choice), `Reload`.
   The list is always split into four groups, each under a heading (bold name, a count pill, a dim
   hint): **To review** (waiting for your review), **To fix** (your pull requests, your move),
   **Waiting** (the author or a reviewer moves next), **Watching** (nothing to do for now).
   A row: the title (wrapped), `repo #n`, author, `base: #n` when it builds on another open pull
   request, `Draft`, a pencil when you have drafts, review decision, checks icon, age. A pull request
   whose base is in the same group sits right under it, set in 16px with a corner icon.
2. **The pull request's bar**: title, `owner/repo #n`, author, `head → base`, `+add −del`, file
   count, status tags (dot or icon + word: Draft, Approved / Changes requested / Review required, or Merged / Closed
   in their place, checks; research counts by severity, `must n` `should n` `nits n`, when there are findings), and at the end of
   that row `Open on GitHub` (a link with an icon). Buttons in groups split by a thin line, beside the title, or under
   it (on more than one row if need be) where the title would get less than 320px: a segmented `Diff | Code | Tests`; `Details`, `Research`, `Ask <agent>` (`Ask Claude Code`); `Submit review` (with the draft count),
   on your own pull request `Run CI again` (when its checks failed) and `Merge`.
   One button is filled: `Submit review`, or `Merge` on your own pull request. Buttons and inputs have 4px corners, cards 8px. `Ask <agent>` opens a row of question chips and an input.
3. **The files** (250px; 160–560): `Viewed N / M` over a tree, with `Since` (once you reviewed an earlier commit) and
   `Commits` (with two or more) at the end of that row. Folders (chevron, `name/`, folded by
   a click; a folder holding one folder is joined with it), then files: a Viewed checkbox, the name,
   `Added` / `Deleted` / `Renamed`, the count of comments on it, a research badge (findings not
   drafted or dismissed, colored by the most severe: `must n` in red, else the count in yellow or
   gray; hidden while the research is hidden), a pencil, `+add −del`. Tests (`_test.go`, `testdata/`,
   `tests/`, `__tests__/`, `e2e/`, `.test.ts`, `.spec.js`, `test_*.py`, `_spec.rb`, `*Test.java`) next
   under `Tests`, in a tree of their own (its folders fold apart from the code's), not dimmed. Generated files
   (generated code, lock files, API descriptions, snapshots, mocks) last under `Generated`, dimmed,
   by their whole path.
4. **The diff**, one file at a time. A bar: `Prev` / `Next`, the path, tags, a hint or the marked
   name with its count and ‹ › ×, `Split` / `Unified` (a file with one side, or a diff under 520px, is always unified),
   `Viewed`, a `Keys` chip (its tooltip lists the keys and what the mouse does); under 560px it wraps, the path
   keeping 100px, and the search's bar takes two rows under 320px. The list folds to a 44px rail
   (`<` at its top or `pr-review.fold-list`; kept across starts). Rows 20px: [+ 20][line number 40][mark 8] then the code; split, each half wraps. Added
   lines `ansi2` at 9% behind, removed `ansi1`. Removed lines pair in order with the added lines right
   after them; in a pair, the words (letters, digits and `_` runs, spaces, single other characters)
   the other line lacks get the line's color at 30% (by the longest common run of words), unless the
   two share less than 40% of their non-space characters. Selection, search hits and the marked name
   draw over it. Comments as cards under their line (the writer's
   round GitHub picture at 16px, author, age,
   limited Markdown: quotes, code, bold, headings, lists, shields badges); drafts in the accent color.
   The composer opens at the foot. A hunk header reads `Show N lines above` (with how many are left
   when more than 20) with an arrow, on a raised band: a press shows 20 more of the head file's lines
   above it (`expand.js`); a row after the last hunk shows those below. A gap of one line is shown at
   once. Shown lines take no comments, as on GitHub.
5. **The side pane** (400px; 280–800) for `Details`, `Submit review` or `Merge`.
   The diff keeps 240px: where another pane open beside the review leaves less, the side pane goes under the diff and
   the files over it (30% of the height at most), and the widths dragged come back with the room. The line in the
   middle of the diff stays there when its width changes.
6. **The agent pane** on the right (560px; 360–1100, hidden until asked): a bar of the pull
   requests' agent tabs and the tab's terminal.

## How it behaves

- **Language**: Japanese when the Mac's first preferred language is Japanese
  (`defaults read -g AppleLanguages`), else English; the switch at the list's foot cycles
  日本語 → English → Mac, kept in the mod's localStorage (`lang-ja` / `lang-en` / `lang-auto` too).
- **Agent**: the switch at the list's foot names the agent that researches and is asked, and cycles
  through those installed here (`knownAgents()` with `installed`, kept in localStorage until it
  answers again), the pick kept too (`pr-review.agent-<key>`: `agent-codex`). Research works with
  Claude Code, Codex and Cursor; with another, the research button's tip says to switch. With two or
  more models in `config.json`'s `research.<agent>.models`, the one picked follows the agent's name
  (its `label`; the tip lists them all) and a click picks the next; kept per agent
  (`pr-review.model-<n>`), used for research and Ask (`--model`, `-m` for Codex).
- **Lists** load every 5 minutes and on `Reload`, from every GitHub `gh` is signed in to (`gh auth status --json hosts`;
  a `gh` too old to say is asked about github.com). One that can't be read keeps the pull requests it had while the
  others are read. A 502 from GitHub's search is retried once. The pull request shown
  follows: its state (asked for by itself when it is in no list any more), and its comments and checks when they
  changed, the line being read staying in place. Not after a push: comments then have the new diff's lines, so they
  wait until that is loaded.
- **Groups** come from rules: your draft → Watching; your pull request with failing checks, changes
  requested or approved → To fix, else Waiting; a review request → To review (Watching for a draft or
  a bot, Waiting when checks fail); you reviewed and it was pushed since → To review, else Waiting;
  anything else → Watching.
- **Filter** narrows what is loaded (no GitHub search): words match title, number, repository and
  author; `review:required|approved|changes`, `is:draft`, `ci:failing|passing`, `author:`, `repo:`.
- **Diff**: hover a line and its `+` shows; click it to comment; drag from a `+` across lines of the
  same side and hunk for a multi-line comment (Shift-click widens too). Click a name to mark every
  whole use of it. Drag over text to select it (I-beam pointer); Cmd+C or the bar's `Copy`;
  `Ask` beside it opens the question box with those lines.
- **Newest commit**: the list may be minutes old, so opening a pull request asks for its head commit along
  with the diff, and code, research and comments go with that commit. A later reading of the list that finds
  another head keeps the diff shown and puts a line above it (`この PR は、開いたあとに更新されています`) with
  `読み直す`, which opens the new diff at the same file.
- **Parts of the diff** (`part.js`): `Commits` shows one commit's changes, first the one after your last review;
  a commit in `Details` opens the same way. `Since` shows what changed between the commit you last reviewed and the
  head. A line over the panes says which (`2 / 5`, the commit, ‹ ›) and goes back with `Whole pull request`. The
  changes come from the clone (a commit it lacks is fetched), else from GitHub's compare, which can't tell those of a
  rewritten history. Lines are matched with the pull request's whole diff: one that a later commit changed
  takes no comment. A merge commit and `Since` show only the files the pull request changes; the base's changes to
  those may be among them, and the line says so. Viewed is on the pull request's file as a whole, so one commit
  shows no marks. Commands `pr-review.next-commit`, `prev-commit`, `since-review`.
- **Local** (`local.js`, `local.sh`): the branches here that moved in the last two weeks and differ from the default
  branch, or have uncommitted changes: the clones under `~/ghq` and the repositories open in Herdr, with their
  worktrees. One opens as a pull request does: its diff is from where it left the default branch to all that is in the
  folder. Uncommitted changes and new files are made a commit on a temporary index that no branch leads to, so the
  folder, its index and its branches stay as they are; they show as the last commit, `n file(s) not committed`. Viewed
  marks are kept in localStorage, by each file's content. The folder shown is looked at every 15 seconds while the
  window is visible, and a line above the diff says when it changed. In place of `Submit review`, `Hand to an agent`
  sends the comments, each with its line's text, and what is written about the whole to an agent running in the folder
  (`hc send`) or to a new one started there, asking it to fix them without committing, pushing or posting. The
  comments stay on their lines, gray, until deleted; one edited can be handed over again; `Since` shows what changed
  after that. No merge, CI or `Open on GitHub` here. Another mod opens a folder's branch with shared `pr-review.open`
  = `{ dir, at }` (a pull request: `{ url, at }`).
- **Viewed** is GitHub's own mark (`viewerViewedState`, `markFileAsViewed` / `unmarkFileAsViewed`),
  read when the pull request opens; marking the shown file goes on to the next one not viewed, in the code
  view too. There, this and the next and previous file keys pass over deleted files, which have no code to show.
  The mark shows at once and is taken back if GitHub refuses it.
- **Comments**: drafts, and the review's summary while the app runs, are kept per pull request, the drafts in
  localStorage until sent. A draft keeps its line's text: after a push it moves to where that text is now, when the
  file has it once; one that fits no line goes into the review's text. In the comment box
  Enter starts a new line (the editor does that itself and also emits `submit`), and only a `submit`
  with `secondary` (Cmd+Enter) saves the draft. Leaving the box (another line, file, pull request, the preview,
  a finding) saves what is written there as a draft unless it is still the text the box opened with;
  pressing the line or thread the box is open on only focuses it. `Cancel` discards. Resolved threads
  (`isResolved` from GraphQL) are folded to one `Resolved` row; a click opens or folds them again
  (one with a draft reply stays open), in the diff and in the preview's column. `Resolve` on a thread's first comment and
  `Reopen` on a resolved one's row do that on GitHub at once (`resolveReviewThread` / `unresolveReviewThread`), taken
  back if GitHub refuses; they show only where GitHub lets you (`viewerCanResolve` / `viewerCanUnresolve`). Threads on outdated lines
  (REST `line` null; `original_line` kept) come after the file's lines in the diff, under `古い行のコメント（n）`,
  and after the file's comments in the preview's column, each labelled `古い行 L<n>`; they can be answered
  and a draft reply to one keeps its place. Comments on unchanged lines the diff leaves out come before those, under
  `差分に出ていない行のコメント（n）`; those on the whole file (`subject_type` `file`) come before its lines. Labels `ask` / `imo` /
  `nits` / `tsubuyaki` insert a shields.io badge. `Submit review` sends one review (Comment or
  Approve) after a second press; with replies it builds a pending review, adds the replies, then
  submits it (deleting the pending review if a step fails). `Submit review` waits until the diff and the comments are read, takes
  the comment still open along, and clears only what was sent. A reply can instead go alone, at once: `返信だけ送る` in the
  reply box arms on the first press (`もう一度押すと送信`) and posts on the second
  (`POST repos/{repo}/pulls/{n}/comments/{root id}/replies`), removes the draft it was, and reads the
  pull request again; an error says to check GitHub before sending again, and a reply whose box was left meanwhile
  is kept as a draft. A draft copies as text headed by its file
  and lines (`path:10–14`, `（削除側）` on the old side, `（<login> への返信）` for a reply): `Copy` on its
  card and in the comment box (what is written now), an icon per draft and `Copy all` in the
  `Submit review` pane (every draft under `<repo>#<number> <title>` and the URL, in file and line
  order). Commands `pr-review.copy-drafts` and `pr-review.copy-draft-<n>`.
- **Hover**: the pointer resting 450 ms on a name in the diff or the code view shows a card under it
  (over it in the pane's lower part), at most 640px wide, scrolling inside. For Go on a line of the head,
  gopls' `textDocument/hover` (Markdown, through gopls-lsp's `hover`): the declaration's code block in
  the code's colors, the doc comment, and a footer with the pkg.go.dev page (the methods' block left
  out). Elsewhere (another language, a deleted line, gopls failing) the definition the word search finds
  first, from the comment above it to where its brackets close (a function's or class's signature up to
  `{`, then ` … }`), at most 40 lines, with `path:line` in the footer (a press opens it; Ctrl+- comes back).
  Moving off the name, a press, the wheel or leaving the pane hides it; over the card nothing changes.
  Answers are kept per name and place. Opening a pull request with Go files asks gopls about one file's
  package clause in the background (once per head commit), so the commit is loaded before the first hover.
- **Details**: the description's pictures uploaded to GitHub (`github.com/user-attachments/assets/…`,
  readable only signed in) are fetched once with `gh api` into `data/pr-review/images/` and drawn where
  they are (a company's GitHub gives them to a browser's login only: they are read at the signed addresses in
  the description's HTML from its API): a Markdown table holding one is drawn natively with each picture in its cell (picture columns
  twice as wide), a line of pictures as those pictures, the rest as Markdown. At most 640px tall; a press
  opens one with `open`.
- **Merge** (your own pull request): the pane says the method (squash, else merge, else rebase, as the
  repository allows), GitHub's merge state and why it can't merge; the button merges on a second press,
  after reading the state again. A pull request in a GitHub stack merges with `gh stack merge <n>` (it and
  every unmerged one below it). `Run CI again` reruns the failed jobs of the head commit's failed GitHub
  Actions runs.
- **Alert tabs**: a `config.json` tab with `"alert": true` counts its pull requests by someone else, not
  draft, not by a bot, with no review by a person (`latestReviews`), shared as `pr-review.alert`.
- **Code view** (`Code`, Cmd+Shift+C at the same line): F12 goes to the marked name's definition
  (several candidates listed above); for Go, gopls answers by type first and the word search of `git grep -p` (a function's own variables left out) is the fallback. A definition in a service's generated gRPC code
  (`proto/gen/go/<svc>/…_grpc.pb.go`) of a name that is an RPC there (`rpc Name(` in `proto/src/<svc>/`)
  opens the method that answers it instead (`func (s *Server) Name(` in `pkg/<svc>/adapter/`), the generated
  definition listed after it as `生成コード`. A method of an interface (its line `Name(` with no `func`)
  opens its implementations (gopls' `textDocument/implementation`; mocks, tests and generated code
  left out), the nearest first, the interface's method listed last as `インターフェース`. Shift+F12 lists the uses at once by word (strings and comments
  left out), then for Go replaces them with gopls' answer by type; when the name is an RPC
  (`rpc Name(` in `proto/src/<svc>/`), the calls through that service's generated gRPC client from
  other services (`gRPC ← <service>`) and the server method they land in (`impl`) are added. Pressing
  again goes to the next use. Ctrl+- / Ctrl+Shift+- go back and forward, to the diff too. The current
  line shows its last change (author, age, `this PR`, summary; click opens the commit). Cmd+F (or
  Ctrl+F) searches the file shown, Enter / Shift+Enter, Esc. Jumps put the line in the middle.
  Cmd+click a file in the tree opens it in a second column on the right (an `x` in its header closes
  it). Each column keeps its own file, history, mark, selection and search; F12 and Shift+F12 open
  in the column where they were pressed. While a lookup or a file read is pending, the bar over the
  diff or the code is tinted (the accent at alpha `1f`), a 2px accent line along its bottom pulses
  (`loop("opacity")`, 900 ms), and a spinner says what is awaited (`「name」の定義を gopls で探しています…`,
  the uses, the file being read) in place of the hint.
- **Tests** (Go only; `テスト` in the header, `ケース一覧` in a `_test.go` file's bar; commands
  `pr-review.tests`, `tests-all`, `tests-file`, each again back to the diff): the tests as a list of
  cases. `testcases.sh` runs `testcases/main.go` (built once into `~/Library/Caches/herdr-pr-review/bin/`,
  rebuilt when its source changes; exit 2 without `go`), which reads Test functions with go/ast: the
  cases of the tables they range over (a slice or map literal of structs, named by a field such as
  `name`, `desc` or `title`, or by the map key) and subtests started with a literal name
  (`t.Run("name", …)`), each with its lines, source and fields; a case with the same body under
  another name counts as renamed. Read from the clone, else through GitHub, at the head commit
  and at the merge base (`compare/base...head`'s `merge_base_commit`, what GitHub diffs against).
  Three tabs: `PR の変更` (cases added, changed, removed, file by file; unchanged ones folded under
  `変更のない n 件を表示`; a changed case's changed fields as `−`/`+` rows with the words that differ
  marked; `手順の変更` on a function whose code around the cases changed; `正常系 n・異常系 m` by the
  case names' heads `ok:` / `err:`), `全体` (every test at the head commit as a folder tree with a
  search box; needs a clone) and one file's cases. First in `PR の変更`, `テストが変わっていない変更`:
  functions changed in non-test, non-generated Go files whose same-folder tests named for them
  (`TestType_Method`, `TestFunc`) are unchanged or missing. Pressing a row goes to its lines: the diff
  at the first changed line when the diff has them, else the code view. Up to 600 rows the list is a
  plain scroll area (`pr-review.tests-row-<n>` presses row n), more a virtual list;
  `pr-review.tests-search-<text>` types in the search box, `pr-review.file-<path>` opens a file.
- **Preview** (Markdown files only; `Preview` in the file bar, or the command `pr-review.preview`):
  the file at the head commit, drawn block by block (headings, paragraphs, list items with their
  nesting, tables, quotes, code fences, front matter as YAML). A fence counts at any indent (one under a
  list item, after a blank line, is often 4 spaces in): its lines lose the fence's indent and the block
  sits as far in, as does an indented paragraph. Pressing a block opens the comment box
  on its lines: all of them when they are one stretch of one hunk, else the first line in the diff;
  a block outside the diff says it can't take a comment. Drafts and GitHub's threads on the file show
  as a count on their block (orange with a thread, gray for drafts only) and in a column on the right
  (`Reply` on threads, `Edit` on drafts); pressing one there selects its lines and scrolls the preview so
  their block is at the top (the blocks are the scroll area's own children: `scroll_to_item` the last
  block, then 50 ms later that one, since it scrolls only as little as needed). `pr-review.preview-line-<n>` presses the block holding line n.
  Text in the preview can be selected; Cmd+C copies it (the preview takes no focus, so a selection
  hands the keyboard to a focus handle of the view's own).
  A bar 12px left of each block marks what the diff changed in its lines, each line an equal part
  top to bottom: green (`ansi2`) added, blue (`ansi4`) rewritten (an added line in place of a deleted
  one, paired in order within a stretch of `-` then `+` rows), and a 3px red (`ansi1`) mark where lines
  were only deleted (those deleted between two blocks go on the next one, those after the last
  block on it). With blue or red, a 16px lane around the bar shows, while the pointer is on it, a
  card under the block (over it when the block is in the lower half of the pane): the block's
  stretches of the diff, `−` rows over `+` rows, a rewritten pair compared token by token (a token:
  a run of letters and digits, one Japanese character, or any other character; LCS) with what differs
  marked. The card is drawn in the pane over the scroll area from the block's and the pane's
  `bounds` (mouse-move events), and has no handlers so the pointer goes through it; base's
  `HoverCard` around a block misplaced its hit area once scrolled and scrolled the preview when it
  opened. A press on the lane doesn't pick the block.
  A fence in a language the diff colors (by name, `bash` `shell` `typescript` `golang`, or by file
  extension) is drawn by the view itself: its lines through `highlight.js` with the diff's colors
  (`segColors`), in the terminal font at 12.5px, scrolling sideways, under a 26px bar with the
  language and `コピー` (copies the code, then a toast). Its text can't be selected; other fences
  stay Markdown text.
- **Mermaid** in the preview: each ```` ```mermaid ```` block is laid out by Mermaid in headless Chrome
  and shown as SVG on white, shrunk to fit; code and a reason show while it draws or when it fails.
  A click on the diagram enlarges it over the preview at 1x to 4x (sizes that would exceed 3600px
  are not offered), dragged or scrolled about and kept 24px inside the edges; `この図にコメント`
  picks its block, `閉じる` closes it.
- **Ask**: the question chips (`Review`, `Diagram`, or yours from `config.json`) and an input.
  The first question opens a tab `<repo>#<n> review` running the agent picked (its `run` from `knownAgents()`: `claude`,
  `codex --no-daemon`, `agent` for Cursor) in the clone (read-only
  instructions in the first message) and shows the right pane; with a session already there, the pane
  opens on it and the question is sent into it (`hc send`, which waits for an unsent draft), as long as its agent
  still runs: a tab whose agent has exited is a shell, so a new session starts instead. `pr-review.ask-<n>` asks the nth chip's question.
  `Ask` on a selection (`pr-review.ask-lines`) adds the lines it touches, whole, to the next question, as chips in the
  question box (an `x` leaves one out); several selections go together. They are sent before the question, each as
  `path:10-14` and a code block, a `diff` one when removed or added lines are among them.
- **Research** (`下調べ` in the header, or `pr-review.research`): the agent picked, only reading, with the model and effort from
  `config.json`'s `research.<agent>` (Claude Code: `claude -p`, Read / Grep / Glob only, default `opus` /
  `high`; Codex: `codex exec --sandbox read-only --output-schema`; Cursor: `agent -p --mode ask`; the last
  two with their own settings by default) reads the head
  commit's files with the description, the diff and the documents the description links to on GitHub
  (`<host>/<owner>/<repo>/blob/<ref>/<path>` on github.com or the pull request's own GitHub, ending in `.md`, `.markdown`, `.mdx`, `.txt`, `.adoc` or
  `.rst`: the first five, 40000 characters each, read with `gh api` beforehand), and answers in a JSON
  schema (Cursor takes none: the request asks for the JSON, read out of its answer's text): findings of kind `mismatch` (code against the description, a design document or ADR, or
  other code) or `unexplained` (a choice whose reason is in no comment, not in the description and not
  in a design document or ADR: one written there counts as explained; when a linked document can't be
  read, what it likely decides is not called unexplained), and on your own pull request only
  `supplement` (a choice the code and the description don't explain but a design document or ADR does:
  always `nit`, its comment ready to post, citing the section; any from someone else's pull request are
  dropped), each with a `severity`
  (`must`: behaves wrongly in ordinary use once merged; `should`: disagrees with what is written,
  leaves a reader to guess, or goes wrong only under rare conditions such as simultaneous actions, a
  screen left open across a day or month, or more items than an API returns; `nit`: nothing goes
  wrong if it stays; nothing is `must` when the diff changes only documents), `path`, `line`,
  `title`, `points`, `sources` and a draft `comment`. Problems already in code the pull request
  doesn't change are left out, unless its change makes them happen or reach further. Findings on lines the diff doesn't show
  are left out; the rest are kept most severe first. Each shows under its line as a box headed
  `下調べ · must · 食い違い`, red (`blocked`) for must, yellow (`ansi3`) for should, gray for nits (by kind, red for mismatch
  and yellow for unexplained, in research from before severities), with its grounds; nits start folded, as one row headed `下調べ · nits · <kind>` (`補足` for a supplement);
  a click opens the comment box with the draft (on your own pull request a note of what to explain,
  otherwise a question, starting with the nits badge for a nit), where `対応不要` dismisses it. A finding with a draft made from it, or
  dismissed, folds to one row (deleting the draft brings it back). The button reads `下調べ n/m`
  (handled / all), led by the musts not yet handled (`下調べ must 2 · 0/7`): a press shows or hides the findings, Shift+press asks again. The answer is kept
  per head commit in `data/pr-review/research/`, with the agent, the models that answered (as the agent names them; Cursor's from its
  `stream-json` `init` event, Codex's from `~/.codex/config.toml` when none was asked for) and the linked
  documents (the button's tip says how many were read).
  `コピー` on a box, `下調べをコピー` in
  the comment box opened from one, and `全部コピー` in the header copy findings as text, most severe
  first: `path:line [severity · kind] title`, its points, its grounds; all of them start with the
  pull request.
- **Slack links** (optional): `data/pr-review/slack-threads.jsonl`, lines of
  `{"pr": "<url>", "thread": "<slack url>"}`, puts a Slack icon and button on those pull requests.

## Built from

- `layouts/pr-review.json`: a row `root` with `review-main` (block, `mod: pr-review`, min 600,
  `canvas`) and `review-chat` (column, hidden, 560px): `review-chat-head` (34px, `mod: pr-review`,
  `props.role: "chat-head"`) over `review-chat-tab` (`tab: active`).
- `mods/pr-review/`: `main.js` (the view; roles `main` and `chat-head`), `i18n.js` (`L(ja, en)` and
  the Mac's language), `github.js` (`gh`: GraphQL search, `gh pr view` / `diff` with a per-file
  fallback for very large pull requests, review comments, Viewed marks, `submitReview`), `diff.js`
  (unified diff → rows; quoted and non-ASCII paths; tree order, then tests, generated files last), `part.js` (one commit's
  changes, or those since your review), `local.js` and `local.sh` (a branch here in a pull request's place), `handoff.js`
  (its comments to an agent), `highlight.js`
  (a small per-language tokenizer), `code.js` (files, definitions, uses, blame from the local clone
  with `git show` / `git grep` / `git blame`), `tree.sh` (the head commit taken out of the clone's
  git objects into a cache folder, the five most recent kept), `research.js` and `research.sh` (the research: the
  request, the schema, the agent run headless in the head commit's files), `gopls-refs.sh` (gopls on that copy of the
  commit: definitions and uses, plus the gRPC bridge), `lsp/main.go` (gopls-lsp: a small server, standard
  library only, that keeps up to three LSP sessions open through the shared gopls daemon (definitions, uses and implementations) and exits
  after 30 idle minutes; also asked `hover`), `merge.js` (the merge pane and rerunning CI), `preview.js` (the Markdown preview: blocks with their lines, the
  comment column, Mermaid and the enlarged view), `tests.js` (the tests as cases), `testcases.sh` and
  `testcases/main.go` (the cases of Go test files as JSON, standard library only), `render-mermaid.mjs` (Node: starts Chrome headless
  with a throwaway profile, drives it over the DevTools protocol, writes `<key>.svg` and `<key>.json`).
- `data/pr-review/mermaid/mermaid.min.js` (not in the repository; installed from npm) and
  `data/pr-review/mermaid/cache/` for drawn diagrams.
- herdr: `exec`, `hc`, `run` (`layout.show` / `layout.hide`, `tab.new`, `tab.select`, `tab.close`),
  `knownAgents`, `spaces`, `panes`, `theme`, `settings` (font and zoom), `notify`, `nextCommand`, `appHome`,
  `readTextFile`, `home`.
- `keys.json`: the section `layout:pr-review` and terminal pass-through for the same keys. Labels
  come from `keys()` at run time (`⇧⌘J`), so a key someone rebinds shows as theirs.
- `data/pr-review/images/`: the description's uploaded pictures, fetched once.
- `data/pr-review/avatars/<host>/`: the pictures of those who commented, fetched once with `curl` (a login is someone
  else on another GitHub).
- `data/pr-review/config.json` (optional): `tabs` (with `alert`), `prompts` and `research` (per agent, `claude` / `codex` / `cursor`: `model`, `effort`, `models`).
- `data/pr-review/research/`: the research kept per pull request and head commit.
- Programs: `gh` (logged in), `git`, `defaults`, optionally `gopls` and `go` (`go` also for Tests), `claude`, `codex` or Cursor's `agent`, and for
  Mermaid `node` (22+, for its WebSocket) and Google Chrome.

## Watch out

- `gh api` without `--hostname` asks its default GitHub, even for a pull request on another one: it would read from, or
  write to, a repository of the same name there. Name the host in every call (`api` in `github.js`).
- Pointer positions arrive in window pixels scaled by the person's zoom: divide by
  `settings().zoom` before comparing with layout sizes (text columns, the `+` hit area).
- An input's placeholder can't change after it is made: draw the hint behind an empty input instead,
  so it follows the language.
- Virtual list rows take no handlers and repaint on hover only when the list re-renders. The diff is
  always a virtual list: its pane finds the row under the pointer from the rows' heights and the
  list's `offset().y` (layout px, the pointer unzoomed), for the `+`, drags, selection and the `コピー`
  chip (told from a press on its card by where it lands). A handler on anything inside a row (the
  blame tag too) makes the whole list draw nothing: draw plain text there.
- Work out the rows of `全体` (every test of a large repository) after the draw, not in it, and read `keys()` once
  per draw: together they can pass the half second, and the screen then stays as it was under an error.
- `TextEncoder` does not exist in this runtime: decode git's octal-quoted paths via percent-encoding
  and `decodeURIComponent`.
- Cut lines over 1000 columns before untabbing, and untab by splitting at the tabs: a regex that looks from the
  line's start for each tab stalls on minified files.
- Herdr ends a run of the script that takes half a second, and nothing after it runs, not even a `catch`: the
  diff stays loading and the command loop is gone. Color a file's lines 150 ms at a time, and pair a split row's
  sides only when the row is drawn.
- A virtual list takes at most 10,000 rows; with more, the whole screen can't be drawn. A file with more is cut
  there, its last row saying `… (the rest is on GitHub)`.
- An exception in the command loop ends it silently: catch per command and notify. Two methods with
  one name in a class: the later wins without a word.
- Mermaid puts labels in HTML (`foreignObject`), which Herdr's SVG renderer doesn't draw: turn
  `htmlLabels` off (top level and `flowchart`) so labels are SVG text, and name a Japanese font.
- Mermaid fits a diagram to the page's width: set the SVG's width and height from its viewBox.
- Herdr keeps an image it loaded by its path: a change in how diagrams are drawn needs new file
  names (a version in the key). An image is one GPU texture: very large ones break, so cap the zoom.
- An image in a flex column stretches: give its box an explicit width and height.
- Sizes from `on_size_change` are zoomed as pointer positions are: divide them too.
- The app's PATH may lack Go's tools: `gopls-refs.sh` borrows the login shell's PATH. So does `research.sh`, for
  the agent.
- The research is costly: at high effort, a run on a large repository read for about four minutes
  and took a large share of a Claude session's usage. It runs only when asked, and its answer is kept.
- `claude -p --json-schema` puts the answer in `structured_output`; `modelUsage` names the models.
  The extracted tree is not a trusted workspace, so Claude Code ignores the repository's own
  `.claude/settings.json` permissions there (only reading tools are given anyway).
- Codex holds to a schema only when every object is closed (`additionalProperties: false`) and every
  field required: the schema is written so (Claude Code takes it as well). Its last message (`-o`) is
  the answer, not what it prints along the way. Its read-only sandbox still lets it read outside the
  folder; nothing is written.
- Cursor's `agent -p` takes no schema and often writes a sentence before the JSON: the request asks
  for the JSON alone, and the JSON is read from the first `{` whose text up to the last `}` parses.
  `--mode ask` keeps it from writing.
- Neither Codex nor Cursor's `json` output says which model answered. Cursor's `stream-json` does, in
  its first event (`init`, as people read it: `Grok 4.7 500K Extra High Fast`); Codex's comes from
  `~/.codex/config.toml` (`model`, `model_reasoning_effort`, before any section).
- An ADR is often in another repository (the service's, linked from a deployment repository's pull
  request). Claude Code runs in this repository's files and can't open the link, so the research reads
  linked documents first; without them it asked again for reasons the ADR gives.
- A finding's box is a row of the diff list: like comments, it is wrapped ahead of time and pressing
  it goes through `pressRow`.
- Assumes macOS (`defaults`, `dscl`, `~/Library/Caches/herdr-pr-review` for gopls trees) and clones
  at `~/ghq/<host>/<owner>/<repo>`. gopls trees are whole checkouts (the five most recent kept);
  one `gopls serve` keeps running on a socket in the cache folder, and gopls-lsp is built into
  `bin/gopls-lsp-<hash>` there with `go build` (again when its source changes). A unix socket path
  may be at most 104 bytes on macOS: keep the cache folder's path short.

## Done when

- The layout loads with no `layout.error`, `herdr-app check mods/pr-review` passes.
- `Review requests` lists the pull requests requesting your review under the four group headings;
  a click shows the files as a tree and the first file not viewed.
- The language switch turns every label between English and Japanese.
- Marking a file Viewed shows as Viewed on GitHub's page; the next file opens.
- A line changing `userID` to `ownerID` shows only those words in the stronger red and green, on both sides.
- Hovering a diff line shows its `+`; a drag from a `+` across lines opens a range comment.
- A draft sent with `Submit review` appears on GitHub as one review.
- `返信だけ送る` pressed twice in a reply box posts the reply in its thread, with no review.
- F12 on a marked name opens its definition; Ctrl+- comes back to the diff.
- Resting the pointer on a Go type in the diff shows its declaration (a struct with its fields) and a
  pkg.go.dev footer within a second of a pull request being open for a few seconds; on a JS name, its
  definition with `path:line`, and a press on that opens it.
- A description with a Before / After table of uploaded screenshots shows them in the table's cells under `Details`.
- On your own pull request, `Merge` shows the method and GitHub's state; merging takes a second press.
- F12 on a Go name tints the bar and shows `「name」の定義を gopls で探しています…` until the definition
  opens, then the bar is plain again.
- F12 on a call through a Go gRPC client opens the service's adapter method, with `生成コード` among the
  candidates.
- F12 on a Go interface method's call (`s.usecase.X(...)`) opens its implementation, not the interface or a
  mock.
- Shift+F12 on a Go RPC handler lists the calls from other services with `gRPC ←`.
- Cmd+F marks matches and Enter steps through them.
- F12 on `u.x()` in Go opens the method of `u`'s type, not another `x` of the same name.
- Cmd+click on a file in the code view shows it in a second column; F12 there stays in that column.
- A resolved thread shows as one `Resolved` row; a click opens it.
- `下調べ` on a pull request shows findings under lines of the diff and `下調べ 0/n` in the header;
  a click on one opens the comment box with its draft, and saving folds it (`下調べ 1/n`).
- On a pull request whose description links an ADR in another repository, the button's tip says
  `PR からリンクされた文書: 1 件を読みました`, and no reason the ADR gives is listed as unexplained.
- On your own pull request linking an ADR, research lists `nits · 補足` findings whose comment cites
  the ADR's section.
- `全部コピー` puts every finding on the clipboard, each starting with its `path:line`, musts first.
- A comment on the whole file shows above its first line, and one on an unchanged line outside the diff below
  its last, each with its writer's picture.
- A push to the pull request shown brings up the line above the diff at the list's next reading; `読み直す` loads the new diff,
  and a draft written before it is still on its line.
- A `nit` finding shows as one folded row; a `must` one is red and counted in the header button.
- A file with a `must` finding shows `must 1` in red in the tree; drafting it changes the badge.
- `errors_test.go` shows under `Tests`, after `errors.go`; Next file goes from one to the other.
- In the preview of a Markdown file where a line was rewritten, the block has a blue bar; the pointer
  on it shows the line before and after, the changed words marked.
- `テスト` on a pull request adding a table case shows it under its Test function as `追加`; pressing it
  opens the diff at the case's first line.
- `Ask <agent>` → `Review` opens a `… review` tab in the right pane, running that agent.
- With the agent switched to Codex or Cursor, `下調べ` shows findings as with Claude Code, and the
  research kept in `data/pr-review/research/` names the agent.
- With two models in `research.cursor.models`, a second switch follows `Cursor` at the list's foot;
  researching with each shows that model in the research button's tip.
