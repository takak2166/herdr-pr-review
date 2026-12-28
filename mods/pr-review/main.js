// PR Review: open pull requests grouped by what to do next, stacked ones under the one they build
// on; one pull request's details and diff, file by file in a tree, with GitHub's Viewed marks; line
// comments sent as one review; a code view with definitions, uses, blame and search; and a coding
// agent's session about the pull request beside it. The words are Japanese or English (i18n.js).
// Two roles (props.role), placed by the layout:
//   (none)       the review screen itself
//   "chat-head"  the bar over the terminal that opens on the right for the agent's session
// Reading goes through `gh`; the only thing written to GitHub is a review, when you send one.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, EditorState, Editor, TextView, Scrollbar, v_virtual_list, VirtualListScrollHandle, ScrollHandle } from "gpui-base";
import { exec, hc, run, theme, settings, spaces, panes, props, home, appHome, readTextFile, notify, shared, setShared, nextCommand, checking, knownAgents, keys, window } from "herdr";
import { hosts, hostOf, repoUrl, searchPrs, onePr, prDetail, prDiff, submitReview, postReply, setResolved, deleteComment, editComment, viewerLogin, slackThreads, viewedFiles, setViewed, bodyParts, imagesOf, avatarsOf, plainLogin } from "./github.js";
import { parseDiff, treeOrder, expandTabs, MAX_LINES } from "./diff.js";
import { partFiles } from "./part.js";
import * as local from "./local.js";
import { agentsIn, unsent, handoffPane } from "./handoff.js";
import { expandable, readFull, reveal, STEP } from "./expand.js";
import { L, setLang, currentLang, macLang } from "./i18n.js";
import { languageOf, highlightLine, sliceSegs, segColors } from "./highlight.js";
import { cloneOf, fileAt, definitions, references, goplsReferences, goplsDefinition, goplsHover, warmGo, definitionBlock, blameLine, wordAt } from "./code.js";
import { previewKind, ensurePreview, togglePreview, previewPane, zoomOver, zoomView, pickLine, oldLine, avatar } from "./preview.js";
import { readResearch, runResearch, severityRank, AGENTS, researchSetting } from "./research.js";
import { ensureTests, showTests, testsPane, isGoTest, pressTestRow, wordDiff } from "./tests.js";
import { loadMerge, rerunCi, mergePane } from "./merge.js";

// The lists are asked for again this often.
const LIST_MS = 300000;
// How often the folder of the branch shown is looked at for changes.
const FOLDER_MS = 15000;
// What a pull request is read with: github.js, or local.js for a branch in a folder here.
const GITHUB = { prDetail, prDiff, viewedFiles, setViewed };
const readerOf = (pr) => (pr.local ? local : GITHUB);
// How it is called: "server #123", or "server fix/login" for a branch here.
const nameOf = (pr) => `${pr.repoName} ${pr.local ? pr.head : `#${pr.number}`}`;
// A diff longer than this many lines is cut (GitHub has the rest).
// So is one file with more rows than the app's list takes (with any more, the whole screen can't be drawn).
const MAX_ROWS = 10000;
// A tab of your own (config.json `tabs`) lists up to this many pull requests.
const TAB_LIMIT = 200;
// Shapes follow the Nest UI design system: radii of 4 / 8 / 12 or full, spacing on a 4px grid,
// text at 11 / 12 / 14 in regular, medium or bold, line icons instead of glyphs.
// Colors are the theme's: that system is light only.
const R = { sm: 4, md: 8, lg: 12, full: 9999 };
const ico = (name, size, color) => svg(`mods/pr-review/icons/${name}.svg`).size(size).flex_none().text_color(color);
const ROW_H = 20;
// The panes the person can widen or narrow by dragging the line beside them.
const PANES = { list: { start: 360, min: 160, max: 640 }, files: { start: 250, min: 160, max: 560 }, side: { start: 400, min: 280, max: 800 } };
// How wide the line between two panes is, and the least the panes beside the diff leave it: its cards whole (58 in, 180 wide).
// And the least of the files over the diff: their heading and a line.
const GRIP_W = 5, DIFF_MIN = 240, FILES_MIN = 57;

// The two tabs that are always there, as on GitHub's Pull requests page; more come from config.json.
const TABS = [
  { id: "requested", label: () => L("レビュー依頼", "Review requests"), query: "review-requested:@me" },
  { id: "mine", label: () => L("自分の PR", "My PRs"), query: "author:@me" },
];
// The branches here (local.js): read on their own, not searched for on GitHub.
const LOCAL = { id: "local", label: () => L("ローカル", "Local"), tip: () => L("PR を作る前の、この Mac のブランチ（直近 2 週間に動いたもの）。レビューして、コメントをエージェントに渡せます", "Branches on this Mac, before a pull request (moved in the last two weeks). Review one and hand the comments to an agent") };
// The order within a group.
const SORTS = [
  { id: "updated", label: () => L("更新順", "Updated") },
  { id: "new", label: () => L("新しい順", "Newest") },
  { id: "old", label: () => L("古い順", "Oldest") },
];
// What to do with a pull request now: the list is always split into these, in this order.
const GROUPS = [
  { id: "read", label: () => L("レビューする", "To review"), hint: () => L("あなたのレビューを待っている", "waiting for your review") },
  { id: "act", label: () => L("対応する", "To fix"), hint: () => L("あなたの PR で、次はあなたが動く", "your pull requests, your move") },
  { id: "wait", label: () => L("返事待ち", "Waiting"), hint: () => L("作者かレビュワーが動く番", "the author or a reviewer moves next") },
  { id: "watch", label: () => L("ウォッチ", "Watching"), hint: () => L("今は何もしなくてよい", "nothing to do for now") },
];
const GROUP_AT = Object.fromEntries(GROUPS.map((g, i) => [g.id, i]));
// The labels a comment can start with: a shields.io badge, as the team writes them on GitHub.
// `color` is the badge's own, for the chip that inserts it.
const TAGS = [
  { id: "ask", color: "#007ec6", badge: "![ask](https://img.shields.io/badge/review-ask-informational.svg)" },
  { id: "imo", color: "#dfb317", badge: "![imo](https://img.shields.io/badge/review-imo-yellow.svg)" },
  { id: "nits", color: "#9f9f9f", badge: "![nits](https://img.shields.io/badge/review-nits-lightgrey.svg)" },
  { id: "tsubuyaki", color: "#66ccff", badge: "![tsubuyaki](https://img.shields.io/badge/review-tsubuyaki-9cf.svg)" },
];
// A label at the start of a comment: one of the badges above, and what follows it.
const LABEL = /^!\[(ask|imo|nits|tsubuyaki)\]\(https:\/\/img\.shields\.io\/badge\/[^)]*\)\s*/;
// The questions "Ask" offers when config.json has none of its own (`prompts`).
const defaultPrompts = () => [
  { label: L("レビューして", "Review"), ask: L("この PR をレビューしてください。気になる点を、重要なものから順に、該当する行と合わせて挙げてください。", "Please review this pull request. List what concerns you, most important first, each with the lines involved.") },
  { label: L("図解して", "Diagram"), ask: L("この PR の変更を図にしてください。関わる部品と処理の流れが分かる図（Mermaid かテキスト）と、短い説明をお願いします。", "Please draw this pull request's change: a diagram of the parts and the flow involved (Mermaid or text), with a short explanation.") },
];
// The name of a pull request's agent tab ends with this (the older Japanese ending is recognized too).
const CHAT_SUFFIX = " review", OLD_CHAT_SUFFIX = " レビュー";
const isChatTab = (name) => name.endsWith(CHAT_SUFFIX) || name.endsWith(OLD_CHAT_SUFFIX);
// What a file with no lines in the diff says instead (diff.js marks why).
// A removed line and the added line paired with it, as GitHub marks them: each side's pieces with
// `changed` ("-" or "+", the line's kind) on the words the other side lacks. Lines that share less
// than SAME_MIN of their non-space characters are left as they are: the whole line is the change.
const SAME_MIN = 0.4;
function markChanges(del, add) {
  const [ox, oy] = wordDiff(del.text, add.text);
  const solid = (s) => s.replace(/\s/g, "").length;
  const same = ox.filter((p) => !p.on).reduce((n, p) => n + solid(p.text), 0);
  if (same < SAME_MIN * Math.min(solid(del.text), solid(add.text))) return;
  del.segs = withChanges(del.segs, ox, "-");
  add.segs = withChanges(add.segs, oy, "+");
}
// `segs` cut where `diff`'s pieces (`{ text, on }`, over the same text) start and end, `changed: sign` where on.
function withChanges(segs, diff, sign) {
  const spans = [];
  let at = 0;
  for (const p of diff) { const n = [...p.text].length; if (p.on) spans.push([at, at + n]); at += n; }
  const out = [];
  at = 0;
  for (const sg of segs) {
    const n = [...sg.text].length;
    const cuts = [...new Set([at, at + n, ...spans.flat().filter((x) => x > at && x < at + n)])].sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const piece = sliceSegs([sg], cuts[k] - at, cuts[k + 1] - at)[0];
      out.push({ ...piece, changed: spans.some(([x, y]) => cuts[k] >= x && cuts[k + 1] <= y) ? sign : null });
    }
    at += n;
  }
  return out;
}

const emptyText = (why) => (why === "renamed" ? L("中身の変更はありません（名前の変更のみ）", "No change to the content (renamed only)") : L("表示できる差分がありません（バイナリか、大きすぎるファイル）", "No diff to show (binary, or too large)"));
// The code view's language for a file, by its extension (as the shipped file viewer names them).
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const MAX_CODE = 400000;

// An inline comment shows whole, wrapped to its box. The list needs every row's height before it
// draws, so the wrapping is done here, by the width each character takes in the diff's font --
// and so is the Markdown, as far as it keeps one line one line: quotes, code, bold, headings, lists.
// Tables, images and diagrams stay as written.
const CHAR_W = 7.2, WIDE_W = 12, COMMENT_LINE = 17, COMMENT_MAX_LINES = 120, QUOTE_PAD = 12;
const charW = (ch) => (ch.charCodeAt(0) < 0x2e80 ? CHAR_W : WIDE_W);
// Where a pointer lands in a line of the diff: the diff's monospace font at 12px is 0.6em a character.
const HIT_W = 7.2, HIT_WIDE = 12;
// Where text starts in a row: one column [+ 20][number 40][mark 8] with gaps of 12; a half of a
// side-by-side row [+ 20][number 40][mark 8] with gaps of 8; a line of the code view [number 48] and 12.
const ONE_X0 = 104, HALF_X0 = 92, PLUS_W = 24, CODE_X0 = 60;
// The narrowest diff whose two sides stand side by side: each half's text still gets some 20 letters there.
const SPLIT_MIN = 520;
// How tall a card's heading is, and the narrowest card with its chips beside the heading: on a narrower one they
// left no room for what the card is, so they go on a line of their own under it (`under`), as a folded card's text does.
const CARD_HEAD = 18, CHIPS_BESIDE = 360;
// The sizes above are at zoom 1, as the layout is written. A pointer's position arrives in the
// window's pixels, which the person's zoom scales (settings.json `zoom`): these turn a position, or
// an element's width, back into the layout's own pixels before it is compared with them.
const unzoom = (v) => (v == null ? v : v / (Number(settings().zoom) || 1));
const localOf = (e) => (e.local_position ? { x: unzoom(e.local_position.x), y: unzoom(e.local_position.y) } : null);
// How long the pointer rests on a name before its definition shows (hoverPop), ms; and the card's widest.
const HOVER_MS = 450, HOVER_W = 640;
// A file of up to this many lines is drawn whole in the code view, so a drag over its text selects it;
// a longer file is drawn as a list of what is on screen. (The diff is always such a list.)
const PLAIN_MAX = 1500;
// The place you read in a list (the diff's, and each column's of the code) is kept as its view grows and shrinks: a pane
// opened or closed beside it. The one who keeps it (`of`) knows what was last gone to (`wentTo`; null: the list's start),
// whether that is still under way (`going`) and where the view was last known to be (`seen`). The list itself is
// `{ of, y, h, end, to, near, there }`: how far down it the view is, how tall the view and the list are, the middle of what was
// last gone to, how far off the view's middle going there can leave it, and whether it is only now gone there.
// Where a view `h` tall is with `to` in its middle, as far as the list's ends let it.
const centered = (to, h, end) => Math.max(0, Math.min(to - h / 2, end - h));
// The place read in a view `h` tall, `y` px down: what was last gone to while the view is where that put it, else what is in
// its middle, or the list's start.
const placeIn = ({ to, end, near, there }, y, h) => (there || Math.abs(centered(to, h, end) - y) < near ? to : y > 0 ? y + h / 2 : 0);
// Where the view was before it came to be as tall as it is: one that grows is pulled back from the list's end first, and tells
// its size after that.
const cameFrom = ({ of, y, h, end }) => (y + h >= end - 1 && of.seen > y ? of.seen : y);
// Whether the place `p` is in a view: what a list went to is, unless it was scrolled away since.
const inSight = (y, h, p) => p >= y && p <= y + h;
// The list is asked to go to `what`: under way for the draw it is laid out after, and the next one, which finds it there.
const goesTo = (of, what) => { of.wentTo = what; of.going = 2; };
// Where the view is at a draw, or under the wheel. Elsewhere than it was left, it was scrolled by hand: what was last gone to
// is no longer what is read, also once the view is back where that had put it (at an end of the list).
const seenAt = (of, y) => { if (!of.going && Math.abs(y - of.seen) >= 1) of.wentTo = null; of.seen = y; };
const drawnAt = (of, y) => { seenAt(of, y); if (of.going) of.going--; };
const wheeledAt = (of, y) => { seenAt(of, y); of.going = 0; };
// How wide the Copy chip on a draft's or a finding's card is, for telling a press on it from one on the card.
const CHIP_W = 52;
// The space between a comment's Edit and Delete chips.
const CHIP_GAP = 4;
// The app ends a run of this script that takes half a second, and nothing after it runs, not even a catch:
// a diff stays "loading", and the loop that takes the keys is gone. So a long file's lines are colored for
// this many ms at a time (colorFile).
const COLOR_MS = 150;
const WIDE = /[\u2e80-\uffff]/;
/** How wide `text` is in the diff's font, px. */
function textWidth(text) {
  if (!WIDE.test(text)) return text.length * HIT_W;
  let w = 0;
  for (const ch of text) w += ch.charCodeAt(0) < 0x2e80 ? HIT_W : HIT_WIDE;
  return w;
}
const IDENT = /[A-Za-z0-9_$]/;
/** The name (identifier) at `x` px into `text`, or null. */
function nameAtX(text, x) {
  return wordAtX(text, x)?.name ?? null;
}

/** The name at `x` px into `text`, whether a `.` comes right before it (`u.name`: a member, never a
 *  variable of a function) and where it starts (in characters), or null. */
function wordAtX(text, x) {
  const chars = [...text];
  const w = (ch) => (ch.charCodeAt(0) < 0x2e80 ? HIT_W : HIT_WIDE);
  let at = 0, used = 0;
  while (at < chars.length && used + w(chars[at]) <= x) { used += w(chars[at]); at++; }
  return wordAtChar(chars, at);
}

/** As wordAtX, for the name that character `at` of `chars` (a line's characters) is in. */
function wordAtChar(chars, at) {
  if (at < 0 || at >= chars.length || !IDENT.test(chars[at])) return null;
  let a = at, b = at;
  while (a > 0 && IDENT.test(chars[a - 1])) a--;
  while (b < chars.length && IDENT.test(chars[b])) b++;
  const name = chars.slice(a, b).join("");
  return /^[A-Za-z_$]/.test(name) ? { name, member: chars[a - 1] === ".", start: a } : null;
}

/** Which of `name`'s places as a word in `text` (from 1) starts at character `start`: gopls is
 *  asked about that one (`x := u.x()` has the name twice). */
function placeOf(text, name, start) {
  const chars = [...text];
  let n = 0;
  for (let i = 0; i <= start && i < chars.length; i++) {
    if (chars.slice(i, i + name.length).join("") !== name) continue;
    if (i > 0 && IDENT.test(chars[i - 1])) continue;
    if (i + name.length < chars.length && IDENT.test(chars[i + name.length])) continue;
    n++;
  }
  return Math.max(n, 1);
}

// One line's inline Markdown as spans: `code` and **bold** lose their marks and keep their look.
function spans(text, bold = false) {
  const out = [];
  // A shields.io review badge (`![imo](https://img.shields.io/badge/review-imo-yellow.svg)`) becomes a label.
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|!\[([\w-]+)\]\(https:\/\/img\.shields\.io\/badge\/[^)\s]*\)/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), bold });
    if (m[4] != null) out.push({ text: ` ${m[4]} `, badge: m[4] });
    else if (m[1] != null) out.push({ text: m[1], bold, code: true }); else out.push({ text: m[2] ?? m[3], bold: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), bold });
  return out;
}

// Spans broken into lines no wider than `width`; lines after the first start `hang` px in.
// A line of code broken into pieces no wider than `width` px, at character boundaries
// (code has no spaces to wait for). Always at least one piece, so an empty line keeps its row.
function wrapCode(text, width) {
  const out = [];
  // Nothing wide in it, as in most code: every piece holds as many characters.
  if (!WIDE.test(text)) {
    const n = Math.max(1, Math.floor(width / HIT_W));
    for (let i = 0; i === 0 || i < text.length; i += n) out.push(text.slice(i, i + n));
    return out;
  }
  let part = "", used = 0;
  for (const ch of text) {
    // The diff's monospace font, as wide as a pointer measures it.
    const w = ch.charCodeAt(0) < 0x2e80 ? HIT_W : HIT_WIDE;
    if (used + w > width && part) { out.push(part); part = ""; used = 0; }
    part += ch;
    used += w;
  }
  out.push(part);
  return out;
}

// The same line's colored pieces (`segs`), broken where wrapCode breaks it.
function wrapSegs(text, segs, width) {
  let at = 0;
  return wrapCode(text, width).map((p) => { const n = [...p].length, part = sliceSegs(segs, at, at + n); at += n; return part; });
}

// Punctuation that closes (。、」 and the like): a line doesn't start with it. Other characters break a
// line one wide character early, so one of these can still end the line.
const CLOSING = new Set("。、，．・：；？！）」』】〕〉》｝ー…,.:;!?)]}");
function wrapSpans(list, width, hang = 0) {
  const lines = [[]];
  let used = 0;
  for (const span of list) {
    let part = "";
    const flush = () => { if (part) { lines.at(-1).push({ ...span, text: part }); part = ""; } };
    for (const ch of span.text) {
      const w = charW(ch);
      const room = width - (lines.length > 1 ? hang : 0) - (CLOSING.has(ch) ? 0 : WIDE_W);
      if (used + w > room && (used > 0)) { flush(); lines.push([]); used = 0; }
      part += ch;
      used += w;
    }
    flush();
  }
  return lines;
}

/** A comment's Markdown as the lines to draw: `{ kind: "text" | "quote" | "code", indent, spans }`. */
function formatComment(text, width) {
  const out = [];
  let fenced = false;
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    if (/^\s*```/.test(raw)) { fenced = !fenced; continue; }
    if (fenced) { for (const line of wrapSpans([{ text: raw || " " }], width - 12)) out.push({ kind: "code", indent: 0, spans: line }); continue; }
    const quote = /^\s*>\s?/.exec(raw);
    const body = quote ? raw.slice(quote[0].length) : raw;
    const kind = quote ? "quote" : "text";
    const room = width - (quote ? QUOTE_PAD : 0);
    const heading = /^#{1,6}\s+/.exec(body);
    const item = /^(\s*)([-*+]|\d+[.)])\s+/.exec(body);
    if (heading) { for (const line of wrapSpans(spans(body.slice(heading[0].length), true), room)) out.push({ kind, indent: 0, spans: line }); continue; }
    if (item) {
      const lead = `${item[1]}${/\d/.test(item[2]) ? item[2] : L("・", "•")} `;
      const hang = [...lead].reduce((n, ch) => n + charW(ch), 0);
      wrapSpans([{ text: lead }, ...spans(body.slice(item[0].length))], room, hang).forEach((line, k) => out.push({ kind, indent: k ? hang : 0, spans: line }));
      continue;
    }
    for (const line of wrapSpans(spans(body), room)) out.push({ kind, indent: 0, spans: line });
  }
  return out.length > COMMENT_MAX_LINES ? [...out.slice(0, COMMENT_MAX_LINES), { kind: "text", indent: 0, spans: [{ text: L("…（続きは GitHub で見てください）", "… (the rest is on GitHub)") }] }] : out;
}

const load = (key, fallback) => JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const stop = (_e, cx) => cx.stop_propagation();
// A finding of the research (research.js): its color, by how much it matters (by its kind when it was
// researched before there were severities), and its name: the severity, then the kind. On your own
// pull request an unexplained choice is a place to write the reason, on someone else's a question to ask;
// a supplement (your own only) is a comment of your own that points reviewers at the design document.
// The strongest color is the must's: `blocked` is a vivid red where ansi1 is a softer one, and yellow is no red.
const findingColor = (f, t) => (f.severity === "nit" ? t.muted : f.severity === "must" || (!f.severity && f.kind === "mismatch") ? t.blocked : t.ansi3);
// The icon a severity's badge and chip carry, so it doesn't rest on color alone.
const SEVERITY_ICON = { must: "circle-alert", should: "info", nit: "circle-dot" };
const findingLabel = (f, mine) => [
  f.severity === "nit" ? "nits" : f.severity,
  f.kind === "mismatch" ? L("食い違い", "Mismatch") : f.kind === "supplement" ? L("補足", "Supplement") : mine ? L("説明を書く場所", "To explain") : L("説明がない", "Unexplained"),
].filter(Boolean).join(" · ");
// Text as GitHub shows it: template comments are left out (and would otherwise swallow what follows them).
// How tall a description's picture is drawn at most (px): a long screenshot is shrunk to fit.
const PIC_MAX_H = 640;
const shownText = (text, max) => text.replace(/<!--[\s\S]*?-->/g, "").trim().slice(0, max);

function ago(iso) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return min < 60 ? L(`${min}分前`, `${min}m ago`) : min < 1440 ? L(`${Math.round(min / 60)}時間前`, `${Math.round(min / 60)}h ago`) : L(`${Math.round(min / 1440)}日前`, `${Math.round(min / 1440)}d ago`);
}

// A pull request's checks, review decision and labels, as GitHub words them.
const ciOf = (pr) => ({
  SUCCESS: ["check", L("チェック成功", "Checks passed"), "ansi2"], FAILURE: ["x", L("チェック失敗", "Checks failed"), "ansi1"], ERROR: ["x", L("チェックエラー", "Checks errored"), "ansi1"],
  PENDING: ["circle-dot", L("チェック実行中", "Checks running"), "ansi3"], EXPECTED: ["circle-dot", L("チェック待ち", "Checks expected"), "ansi3"],
})[pr.ci] ?? ["circle-help", L("チェックなし", "No checks"), "dim"];
const failing = (pr) => pr.ci === "FAILURE" || pr.ci === "ERROR";
// Merged or closed, the review is over: that stands in the decision's place.
const decisionOf = (pr) => ({ MERGED: [L("マージ済み", "Merged"), "ansi5"], CLOSED: [L("クローズ済み", "Closed"), "dim"] })[pr.state] ?? ({
  APPROVED: [L("承認済み", "Approved"), "ansi2"], CHANGES_REQUESTED: [L("修正の依頼", "Changes requested"), "ansi1"], REVIEW_REQUIRED: [L("レビュー待ち", "Review required"), "ansi3"],
})[pr.decision] ?? null;

// Where a thread not drawn under its line belongs, before its author's name (see rebuild's threadsOf).
const whereOld = (old, line) => (!old ? "" : `${old === "away" ? `L${line}` : oldLine(line)} · `);

// What a row of the diff shows, the same in one column and in two: a line (of a side-by-side row, the one on its half
// `h`: "l" before, else after), a comment, a draft or a finding.
const shownOn = (r, h) => (r?.kind === "pair" ? (h === "l" ? r.left ?? r.right : r.right ?? r.left) : r?.comment ?? r?.draft ?? r?.finding ?? r);

// What each column of the code view keeps for itself (the view can show two files side by side).
// `this.<field>` reads and writes the column in use (`this.colAt`); see init() and inCol().
const COL_FIELDS = ["code", "codeAt", "codeBusy", "codeWait", "codeNote", "codeScroll", "codePlain", "codeH", "mark", "markAt", "markWord",
  "candidates", "back", "forward", "findOpen", "findInput", "findHits", "findAt", "findKey"];

// Narrower than this, the search's bar takes two rows, and so does the one over each of two files side by side.
const BAR_MIN = 320;

// The keys keys.json gives one of this mod's commands, written as macOS menus write them ("⌥⌘V",
// "⇧F7"): those of the shown layout's section, else of any section. Empty when no key does it.
// Looked up in `keyTable`, which each draw reads once: a draw asks for some 60 keys, and the app copies its whole
// table at every call -- most of the 50 ms after which the app gives a draw up and leaves the old picture there.
let keyTable = [];
function keysOf(command) {
  const all = keyTable.filter((k) => k.action === `pr-review.${command}`);
  const here = all.filter((k) => k.section === `layout:${shared("layout")}`);
  return (here.length ? here : all).map((k) => keyLabel(k.keys));
}
const keyOf = (command) => keysOf(command)[0] ?? null;
// A tooltip with the key that does the same, when there is one.
const withKey = (tip, command) => { const k = keyOf(command); return k ? `${tip}（${k}）` : tip; };
const KEY_NAMES = { pagedown: "PageDown", pageup: "PageUp", enter: "Enter", escape: "Esc", left: "←", right: "→", up: "↑", down: "↓", space: "Space", tab: "Tab", backspace: "⌫" };
function keyLabel(text) {
  const m = /^((?:(?:ctrl|alt|shift|cmd)-)*)(.+)$/.exec(text.split(" ")[0]);
  if (!m) return text;
  const held = new Set(m[1].split("-").filter(Boolean));
  const key = KEY_NAMES[m[2]] ?? (/^f\d+$/.test(m[2]) ? m[2].toUpperCase() : m[2].length === 1 ? m[2].toUpperCase() : m[2]);
  return [["ctrl", "⌃"], ["alt", "⌥"], ["shift", "⇧"], ["cmd", "⌘"]].filter(([k]) => held.has(k)).map(([, v]) => v).join("") + key;
}
// GitHub's Viewed mark: a box whose border reads on the background, filled and checked when on.
const checkBox = (on, t) => div().size(14).flex_none().flex().items_center().justify_center().rounded(4).border(1)
  .border_color(on ? t.ansi2 : t.muted).when(on, (el) => el.bg(t.ansi2).child(ico("check", 11, t.background)));
// A button's label followed by the key that does the same, dimmed (only the label when no key does).
const keyedLabel = (t) => (label, command) => {
  const k = keyOf(command);
  return k ? h_flex().gap(6).items_center().child(label).child(div().text_size(11).opacity(0.7).child(k)) : label;
};
// What the mouse does in the diff, after the keys in their list.
const MOUSE_HELP = [
  ["名前をクリック　その名前をハイライト", "Click a name: highlight it"],
  ["ドラッグ　文字を選ぶ", "Drag: select text"],
  ["行の + 　その行にコメント（ドラッグで複数行）", "+ on a line: comment on it (drag for several lines)"],
  ["hunk の見出しをクリック　隠れている行を表示", "Click a hunk header: show hidden lines"],
];
// What the review screen's keys do, in the order the key list shows them.
const KEY_HELP = [
  ["next-change", "次の変更", "Next change"], ["prev-change", "前の変更", "Previous change"],
  ["next-finding", "次の下調べ", "Next finding"], ["prev-finding", "前の下調べ", "Previous finding"],
  ["next-comment", "次のコメント", "Next comment"], ["prev-comment", "前のコメント", "Previous comment"],
  ["next-file", "次のファイル", "Next file"], ["prev-file", "前のファイル", "Previous file"],
  ["next-commit", "次のコミット", "Next commit"], ["prev-commit", "前のコミット", "Previous commit"], ["since-review", "前回のレビュー以降", "Since your review"],
  ["next", "次の PR", "Next pull request"], ["prev", "前の PR", "Previous pull request"],
  ["viewed", "確認済み", "Viewed"], ["split", "左右に並べる・1 列", "Split or unified"],
  ["press-research", "下調べ", "Research"], ["ask-lines", "選んだ行について聞く", "Ask about the selection"], ["fold-list", "PR 一覧を畳む・広げる", "Fold or open the list"], ["info", "情報", "Details"], ["send", "レビューを送信", "Submit review"],
  ["refresh", "取り直す", "Refresh"], ["find", "検索", "Find"], ["code", "コード", "Code"],
  ["definition", "定義へ", "Go to definition"], ["references", "参照", "References"], ["back", "戻る", "Back"], ["forward", "進む", "Forward"],
];

export default class PrReview extends View {
  init(_props, cx) {
    this.cols = [this.newCol()];
    this.colAt = 0;
    for (const f of COL_FIELDS) Object.defineProperty(this, f, { configurable: true, get: () => this.cols[this.colAt][f], set: (v) => { this.cols[this.colAt][f] = v; } });
    this.role = props()?.role ?? "main";
    // The language: the one picked on the main screen (kept there), else the Mac's. Both roles follow it.
    this.lang = this.role === "main" ? load("lang", "auto") : "auto";
    if (this.lang !== "auto") setLang(this.lang);
    else if (!checking()) cx.spawn(async (cx) => { setLang(await macLang()); cx.notify(); });
    if (this.role !== "main") return;
    // The coding agent that researches and is asked (a key of Herdr's programs: knownAgents()), and the
    // ones installed here as last seen, `[{ key, name, run }]`, until knownAgents() answers again.
    this.agent = load("agent", "claude");
    this.agents = load("agents", []);
    // The model picked for each agent among config.json's `research.<agent>.models`: { cursor: "<model>" }.
    this.models = load("models", {});
    this.lists = load("lists", { requested: [], mine: [] });
    this.totals = {};
    this.tab = load("tab", "requested");
    // The order within each group ("priority" was an order of its own before groups were always there).
    this.sort = SORTS.some((x) => x.id === load("sort", "updated")) ? load("sort", "updated") : "updated";
    this.showBots = load("bots", false);
    // Folders folded in the file tree, by path.
    this.folded = new Set();
    // Your own tabs and questions, from data/pr-review/config.json (see readConfig).
    this.config = { tabs: [], prompts: null };
    this.configError = null;
    // The files you marked Viewed on GitHub, for the pull request shown: `{ url, id, viewed: Set }`.
    this.viewedOn = null;
    this.askInput = InputState.new({ placeholder: "" });
    this.askInput.on("submit", (_e, cx) => { const text = this.askInput.value().trim(); if (text) { this.askInput.set_value(""); this.ask({ label: text, ask: text }, cx); } cx.notify(); });
    this.widths = { list: PANES.list.start, files: PANES.files.start, side: PANES.side.start, ...load("widths", {}) };
    this.drag = null;
    // The diff shows one file at a time, in one column or with before and after side by side.
    this.file = null;
    this.split = load("split", false);
    this.drafts = load("drafts", {});
    // When each branch here was last handed to an agent, and as it was then: its `myReview`, by address.
    this.handed = load("handed", {});
    this.listError = null;
    // The login on each GitHub, by its host.
    this.logins = {};
    this.loading = false;
    this.listAt = null;
    this.side = null;
    this.askOpen = false;
    // The lines the next question is about (selLines), taken from the selection by "Ask" on it.
    this.askLines = [];
    this.open = { body: true };
    this.picked = null;
    this.detail = null;
    // The files shown: the pull request's (`whole`), or those of the part of its changes shown (`part`:
    // `{ commit, files, cut }`, showPart), null for all of them.
    this.files = this.whole = [];
    this.part = null;
    this.rows = [];
    this.sizes = [];
    this.width = 300;
    this.note = null;
    // Why the details (text, comments, checks) of the pull request shown could not be read.
    this.detailNote = null;
    // When the diff shown was asked for: a list read before that says nothing of a newer head commit.
    this.headAt = 0;
    // The review summaries written and not sent, by pull request (the one shown is in the editor).
    this.summaries = {};
    // When a session was started for a question, by its tab's name.
    this.askedAt = {};
    this.diffBusy = false;
    this.compose = null;
    this.confirm = null;
    this.sending = false;
    this.sendError = null;
    this.threads = new Map();
    // The pictures of those who commented on the pull request: login (plainLogin) → file.
    this.avatars = {};
    // Resolved threads are folded; these (their first comments' ids) were opened.
    this.openResolved = new Set();
    // The threads GitHub is being asked to resolve, or to take that back (toggleThread).
    this.resolving = new Set();
    // Research (research.js): what the agent found for the pull request shown, whether it is drawn
    // in the diff, and the findings dismissed (per pull request and head commit; a finding with a
    // draft made from it counts as drafted). Handled findings fold to one row until opened.
    this.research = null;
    this.researchError = null;
    this.researching = new Set();
    this.showResearch = load("show-research", true);
    this.researchDone = load("research-done", {});
    this.openFindings = new Set();
    this.diffText = null;
    // The code view: one file at the pull request's head, selectable, with the places jumped from and back to.
    this.view = "diff";
    this.code = null;
    this.codeBusy = false;
    // The preview of a Markdown file (preview.js).
    this.preview = null;
    this.codeNote = null;
    this.back = [];
    this.forward = [];
    this.candidates = null;
    this.diffScroll = VirtualListScrollHandle.new();
    // The place read in it (placeIn): what the row last gone to shows (shownOn).
    this.wentTo = null; this.going = 0; this.seen = 0;
    // Where the Markdown preview is scrolled (preview.js): its blocks are the area's children.
    this.previewScroll = ScrollHandle.new();
    // The list of pull requests, scrolled to the one opened (`revealPick` asks for it once).
    this.listScroll = ScrollHandle.new();
    // The list folded to a rail beside the pull request, for more room (kept across starts).
    this.listFolded = load("list-folded", false);
    this.revealPick = false;
    // The tests as a list of cases (tests.js): its state per head commit, its rows and search box.
    this.tests = null;
    this.testsRows = null;
    this.testsSearch = InputState.new({ placeholder: "" });
    // Text selected by dragging over the lines of the diff or the code (Cmd+C copies it):
    // `{ key, side, a: { row, col }, b: { row, col }, active }`, see selKey().
    this.sel = null;
    this.selDone = false;
    // `git blame` of lines looked at in the code view, by "<head sha>|<path>|<line>".
    this.blames = new Map();
    // The search bar over the code or the diff (Cmd+F or Ctrl+F): what it found, the lines in order, and which one is shown.
    // (Each column has its own: see newCol().)
    // The keyboard for Cmd+C: the screen takes it when text is selected (an input keeps its own).
    this.selFocus = cx.focus_handle();
    this.hoverRow = null;
    // The name the pointer rests on in the diff or the code, and its definition once read (hoverMove):
    // `{ key, name, area, col, x, y, state: "wait" | "loading" | "done" | "none", data }`. What was read,
    // by name and place (`key`), null when there is nothing to show.
    this.hover = null;
    this.hoverCache = new Map();
    this.hoverToken = 0;
    // The head commits gopls has been asked to read ahead (warmGo).
    this.warmed = new Set();
    // The row of the diff last clicked: where the code opens, and where Ctrl+- comes back to.
    this.diffAt = null;
    // Of a side-by-side row, the half ("l" before, else after) that the row last clicked (`diffAt`), the marked name's
    // (`markAt`) and the one being read (`view`) are each on.
    this.halves = {};
    this.drag = null;
    this.dragged = false;
    this.codeAt = 0;
    this.pressX = null;
    this.pressY = null;
    this.pressW = null;
    // The name whose every use in the diff is marked (right-click a name to set it).
    this.mark = null;
    this.markAt = -1;
    // Narrows the list shown: words match the title, number, repository or author; a few
    // GitHub-like terms narrow by state (see matches()).
    this.search = InputState.new({ placeholder: "" });
    this.search.on("change", (_e, cx) => cx.notify());
    const writing = { language: "markdown", line_numbers: false, folding: false, soft_wrap: true, font_size: 12.5, value: "" };
    this.editor = EditorState.new(writing);
    // The editor starts a line on Enter itself and also reports it as `submit`: only Cmd+Enter saves.
    this.editor.on("submit", (e, cx) => { if (e?.secondary) this.saveDraft(cx); });
    this.reviewBody = EditorState.new(writing);
    this.relate();
    this.count();
    // A check loads the mod for real: it must not call GitHub.
    if (checking()) return;
    cx.timer.every(LIST_MS, (cx) => this.readLists(cx));
    cx.timer.every(FOLDER_MS, (cx) => this.watchFolder(cx));
    this.readConfig(cx);
    this.readAgents(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        // A command that fails says so, and the keys keep working: an exception here would end the
        // loop, and every key after it would do nothing without a word.
        try { this.command(c, cx); } catch (e) { notify({ title: L(`レビュー画面の「${c}」が失敗しました`, `The review screen's "${c}" failed`), body: String(e?.message ?? e).slice(0, 200), level: "warning" }); }
        cx.notify();
      }
    });
  }

  // Keys (keys.json, `pr-review.<command>`) and `herdr-app do` reach the screen through here.
  command(c, cx) {
    if (c === "refresh") this.readLists(cx);
    else if (c === "code") this.toggleCode(cx);
    else if (c.startsWith("widen-") && this.compose) {
      // `widen-<line>`: what Shift and the + of that line do, for scripts.
      const row = this.current()?.rows.find((r) => r.line === Number(c.slice(6)) && r.side === this.compose.side);
      if (row) { this.pressShift = true; this.plusPressed(row); this.pressShift = false; }
    }
    else if (c === "mark-next" || c === "mark-prev") this.stepMark(c === "mark-next" ? 1 : -1);
    else if (c.startsWith("mark-")) { const n = c.slice(5); this.mark = n === "clear" ? null : n; this.markAt = -1; }
    else if (c === "reply") {
      // Answers the comment last jumped to (`next-comment`), else the first one in the shown file.
      const row = this.rows[this.jumped]?.kind === "thread" ? this.rows[this.jumped] : this.rows.find((r) => r.kind === "thread");
      if (row) this.startReply(row);
    } else if (c.startsWith("say-") && this.compose) this.editor.set_value(c.slice(4));
    else if (c === "research") this.startResearch(cx);
    else if (c === "copy-research") this.copyFindings(this.research?.findings ?? [], cx);
    else if (c.startsWith("copy-finding-")) { const f = this.research?.findings[Number(c.slice(13)) - 1]; if (f) this.copyFindings([f], cx); }
    else if (c === "copy-drafts") this.copyDrafts(this.draftsOf(), cx);
    else if (c.startsWith("copy-draft-")) { const d = this.draftsOf()[Number(c.slice(11)) - 1]; if (d) this.copyDrafts([d], cx); }
    else if (c.startsWith("finding-")) {
      // `finding-<n>`: what pressing the research's nth finding (from 1) does, for scripts.
      const f = this.research?.findings[Number(c.slice(8)) - 1];
      if (f) { if (f.path !== this.current()?.path) { this.file = f.path; this.keepUnsent(); this.rebuild(); } this.startFinding(f); }
    }
    else if (c === "draft-save") this.saveDraft(cx);
    else if (c === "draft-cancel") { this.compose = null; this.composeNote = null; }
    else if (c === "draft-drop-last" && this.draftsOf().length) this.dropDraft(this.draftsOf().length - 1);
    else if (c === "definition") this.goDefinition(cx);
    else if (c === "back") this.goBack(cx);
    else if (c === "forward") this.goForward(cx);
    else if (c.startsWith("select-") && this.code) {
      // `select-<name>`: marks the name and makes its first use the current line, for scripts (people click).
      const name = c.slice(7).replace(/[^A-Za-z0-9_$]/g, "");
      const re = new RegExp(`(?<![A-Za-z0-9_$])${name.replace(/\$/g, "\\$")}(?![A-Za-z0-9_$])`);
      const at = this.code.rows.findIndex((r) => re.test(r.text));
      if (at >= 0) { this.mark = name; this.codeAt = at; this.scrollCode(at, "center"); }
    } else if (c === "next" || c === "prev") {
      // In the order the list draws them: group by group, a stack under its base.
      const prs = this.groups().flatMap(({ rows }) => rows.map((r) => r.pr));
      const to = prs[prs.findIndex((pr) => pr.url === this.picked?.url) + (c === "next" ? 1 : -1)];
      if (to) this.openPr(to, cx);
    } else if (c === "info" || c === "send") this.side = this.side === c ? null : c;
    // `merge`: the merge pane of your own pull request, opened or closed (as its button; merging stays a press).
    else if (c === "merge" && this.picked?.mine && !this.picked.local) { this.side = this.side === "merge" ? null : "merge"; if (this.side === "merge") loadMerge(this, this.picked, cx); }
    else if (c === "ask") this.pressAsk();
    // `ask-1`: asks the first of the questions "Ask" offers, as pressing it does.
    else if (/^ask-\d+$/.test(c)) { const p = this.prompts()[Number(c.slice(4)) - 1]; if (p && this.picked) this.ask(p, cx); }
    else if (c === "sort") this.setSort(SORTS[(SORTS.findIndex((s) => s.id === this.sort) + 1) % SORTS.length].id);
    else if (c.startsWith("open-")) {
      // `open-<number>`: the loaded pull request of that number.
      const pr = [...this.all.values()].find((x) => String(x.number) === c.slice(5));
      if (pr) this.openPr(pr, cx);
    } else if (c === "next-comment" || c === "prev-comment") {
      // The next (or previous) inline comment from the last one jumped to, round to the other end.
      const at = this.stepRow((r) => r.kind === "thread" || r.kind === "draft", c === "next-comment" ? 1 : -1, this.jumped ?? -1);
      if (at >= 0) { this.jumped = at; this.scrollDiff(at); }
    }
    // As in VS Code: F7 the next change, F8 the next problem (here, what the research found).
    else if ((c === "next-change" || c === "prev-change") && this.view === "diff") this.stepChange(c === "next-change" ? 1 : -1);
    else if ((c === "next-finding" || c === "prev-finding") && this.view === "diff") this.stepFinding(c === "next-finding" ? 1 : -1);
    // `press-research`: what pressing the research button does (Shift+press: `research`).
    else if (c === "press-research" && this.picked) this.pressResearch(false, cx);
    else if (c.startsWith("tab-")) this.setTab(c.slice(4), cx);
    else if (/^lang-(ja|en|auto)$/.test(c)) this.setLanguage(c.slice(5), cx);
    else if (c === "config") this.readConfig(cx);
    // `agent-codex`: research with and ask that agent.
    else if (c.startsWith("agent-")) this.setAgent(c.slice(6));
    // `model-2`: the agent's second model in config.json's `research.<agent>.models`.
    else if (/^model-\d+$/.test(c)) { const m = this.modelChoices()[Number(c.slice(6)) - 1]; if (m) this.setModel(m.model); }
    else if (c === "next-commit" || c === "prev-commit") this.stepCommit(c === "next-commit" ? 1 : -1, cx);
    else if (c === "since-review") { if (this.part && !this.part.commit) this.showPart(null, cx); else if (this.sinceReview()) this.showPart({ commit: null }, cx); }
    else if (c === "viewed") { const f = this.shownFile(); if (f) this.toggleViewed(f, cx); }
    else if (c === "split") this.setSplit(!this.split);
    else if (c === "fold-list") { this.listFolded = !this.listFolded; save("list-folded", this.listFolded); }
    else if (c === "preview") { if (previewKind(this.current())) { togglePreview(this); this.keepUnsent(); } }
    // `preview-line-12`: in the preview, what line 12 of the file shows, as if it were pressed.
    else if (c.startsWith("preview-line-")) pickLine(this, Number(c.slice(13)));
    else if (c === "copy") this.copySel(cx);
    else if (c === "ask-lines") this.askSel();
    else if (c === "references") this.goReferences(cx);
    // `search-<text>`: as typing <text> in the search box (for scripts).
    else if (c.startsWith("search-")) this.search.set_value(c.slice(7));
    else if (c === "find") {
      if (!this.picked) return;
      // The search is over the diff's or the code's lines.
      if (this.view === "tests" || this.view === "preview") { this.keepUnsent(); this.view = "diff"; }
      this.openFind();
    }
    else if (c.startsWith("find-")) { if (!this.findOpen) this.openFind(); this.findInput.set_value(c.slice(5)); this.runFind(cx); }
    else if (c === "next-file" || c === "prev-file") this.stepFile(c === "next-file" ? 1 : -1, cx);
    // `file-<path>`: that file of the pull request, as a click in the tree does.
    else if (c.startsWith("file-") && this.files.some((f) => f.path === c.slice(5))) this.selectFile(c.slice(5));
    else if (/^width-(list|files|side)-(\d+|reset)$/.test(c)) {
      // `width-files-320`, `width-list-reset`: one pane's width in px, or back to its usual one.
      const [, pane, to] = c.split("-");
      this.widths[pane] = to === "reset" ? PANES[pane].start : Math.max(PANES[pane].min, Math.min(PANES[pane].max, Number(to)));
      save("widths", this.widths);
    }
    // The tests as cases (tests.js): `tests` (this pull request's), `tests-all`, `tests-file`; again: the diff.
    else if (c === "tests" || c === "tests-all" || c === "tests-file") this.toggleTests(c === "tests" ? "pr" : c.slice(6));
    // `tests-row-3`: what pressing the list's third row does; `tests-search-<text>`: typing it in its search box.
    else if (c.startsWith("tests-row-")) pressTestRow(this, Number(c.slice(10)) - 1, cx);
    else if (c.startsWith("tests-search-")) this.testsSearch.set_value(c.slice(13));
    else if (c === "comment") {
      const at = this.rows.find((r) => r.kind === "+" || r.kind === "-");
      if (at) this.startDraft(at);
    }
  }

  // ---- the lists -----------------------------------------------------------

  // Every tab: the three that are always there, then yours from config.json.
  tabs() {
    return [...TABS, LOCAL, ...this.config.tabs.map((x, i) => ({ id: `my-${i}`, label: () => x.name, query: x.query, alert: x.alert === true }))];
  }
  setTab(id, cx) {
    if (!this.tabs().some((t) => t.id === id)) return;
    this.tab = id;
    save("tab", id);
    if (id === LOCAL.id) this.readLocal(cx);
  }
  setSort(id) { this.sort = id; save("sort", id); }

  // The language: "ja", "en", or "auto" (the Mac's). Kept for the next start.
  setLanguage(to, cx) {
    this.lang = to;
    save("lang", to);
    if (to !== "auto") { setLang(to); return; }
    cx.spawn(async (cx) => { setLang(await macLang()); cx.notify(); });
  }

  // The agents installed here, as Herdr knows them (programs.json can add more).
  readAgents(cx) {
    cx.spawn(async (cx) => {
      try {
        this.agents = (await knownAgents()).filter((a) => a.installed).map((a) => ({ key: a.key, name: a.name, run: a.run }));
        save("agents", this.agents);
      } catch {}
      cx.notify();
    });
  }
  setAgent(key) { this.agent = key; save("agent", key); }
  // The models to pick from for an agent (config.json's `research.<agent>.models`), `[{ label, model }]`,
  // and the one picked: the one kept, else the first; null when there are none to pick from.
  modelChoices(agent = this.agent) { return this.config?.research?.[agent]?.models ?? []; }
  pickedModel(agent = this.agent) { const all = this.modelChoices(agent); return all.find((m) => m.model === this.models[agent]) ?? all[0] ?? null; }
  setModel(model) { this.models = { ...this.models, [this.agent]: model }; save("models", this.models); }
  // The model and effort the agent picked researches with: the model picked among the choices, else
  // config.json's `model`, else research.js's default.
  researchSet() {
    const set = researchSetting(this.agent, this.config?.research);
    const picked = this.pickedModel();
    return picked ? { ...set, model: picked.model } : set;
  }
  // How to start the agent picked for "Ask": with the model picked among the choices, when there are
  // some and the agent takes one on its command line.
  agentArgv() {
    const flag = { claude: "--model", codex: "-m", cursor: "--model" }[this.agent];
    const picked = this.pickedModel();
    return [...this.agentOf().run, ...(flag && picked ? [flag, picked.model] : [])];
  }
  // The agent picked: its key, its name, and how to start it (Claude Code until the list is known).
  agentOf() {
    return this.agents.find((a) => a.key === this.agent)
      ?? { key: this.agent, name: AGENTS[this.agent]?.name ?? this.agent, run: this.agent === "cursor" ? ["agent"] : [this.agent] };
  }

  // Your own tabs and questions: data/pr-review/config.json, read at start and on `config`.
  //   { "tabs": [{ "name": "Team", "query": "repo:owner/name", "alert": true }],
  //     (`alert`: someone else's pull request there that nobody has reviewed yet turns the map's tab red)
  //     "prompts": [{ "label": "Security", "ask": "Look for ..." }],
  //     "research": { "claude": { "model": "opus", "effort": "high" }, "codex": { "effort": "high" },
  //                   "cursor": { "models": [{ "label": "Grok", "model": "grok-4.7[reasoning_effort=xhigh]" }, "gemini-4-carbon-high"] } } }
  // A tab's query is GitHub search (`is:pr is:open` is added). With prompts of your own, they
  // replace the two the screen offers.
  readConfig(cx) {
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(`${appHome()}/data/pr-review/config.json`);
        const c = text ? JSON.parse(text) : {};
        const tabs = (Array.isArray(c.tabs) ? c.tabs : []).filter((x) => typeof x?.name === "string" && typeof x?.query === "string" && x.query.trim());
        const prompts = (Array.isArray(c.prompts) ? c.prompts : []).filter((x) => typeof x?.label === "string" && typeof x?.ask === "string");
        // `research.<agent>`: the model and effort that agent researches with (research.js has the
        // defaults). `research.model` and `research.effort` are Claude Code's, as before there were others.
        // `models`: the ones to pick from below the list, each a model as the agent takes it, or
        // `{ "label": "...", "model": "..." }` to show a shorter name.
        const choices = (x) => (Array.isArray(x?.models) ? x.models : []).map((m) => (typeof m === "string" ? { label: m, model: m } : typeof m?.model === "string" ? { label: typeof m.label === "string" ? m.label : m.model, model: m.model } : null)).filter(Boolean);
        const pick = (x) => ({ ...(typeof x?.model === "string" ? { model: x.model } : {}), ...(typeof x?.effort === "string" ? { effort: x.effort } : {}), ...(choices(x).length ? { models: choices(x) } : {}) });
        const research = Object.fromEntries(Object.keys(AGENTS).map((k) => [k, k === "claude" ? { ...pick(c.research), ...pick(c.research?.claude) } : pick(c.research?.[k])]));
        this.config = { tabs, prompts: prompts.length ? prompts : null, research };
        this.configError = null;
      } catch (e) {
        this.configError = `data/pr-review/config.json: ${String(e?.message ?? e)}`;
      }
      if (!this.tabs().some((t) => t.id === this.tab)) this.tab = "requested";
      this.readLists(cx);
      cx.notify();
    });
  }

  // The bar shows how many wait for you: people's pull requests asking for your review.
  count() {
    setShared("pr-review.count", this.lists.requested.filter((pr) => !pr.bot && !pr.draft).length);
    // The `alert` tabs' pull requests by other people, ready for review, that no person has reviewed yet.
    const alert = new Set(this.tabs().filter((t) => t.alert).flatMap((t) => this.lists[t.id] ?? [])
      .filter((pr) => !pr.mine && !pr.bot && !pr.draft && !pr.reviewers.length).map((pr) => pr.url));
    setShared("pr-review.alert", alert.size);
  }

  // Which pull request another one is stacked on, and how deep, among everything loaded.
  relate() {
    this.all = new Map(Object.values(this.lists).flat().filter((pr) => !pr.local).map((pr) => [pr.url, pr]));
    this.requested = new Set(this.lists.requested.map((pr) => pr.url));
    const byHead = new Map([...this.all.values()].map((pr) => [`${repoUrl(pr)}\n${pr.head}`, pr]));
    this.parent = new Map();
    for (const pr of this.all.values()) {
      const on = pr.base === pr.defaultBranch ? null : byHead.get(`${repoUrl(pr)}\n${pr.base}`);
      if (on && on.url !== pr.url) this.parent.set(pr.url, on);
    }
    this.depth = (pr) => { let d = 0; for (let at = this.parent.get(pr.url); at && d < 20; at = this.parent.get(at.url)) d++; return d; };
  }

  // What to do with a pull request now, and why: [group id, reason].
  triage(pr) {
    if (pr.local) return agentsIn(pr.dir).some((a) => a.status === "working") ? ["wait", L("エージェントが作業中", "an agent is working on it")] : ["read", L("PR を作る前のブランチ", "a branch before its pull request")];
    if (pr.mine) {
      if (pr.draft) return ["watch", L("自分の Draft", "your draft")];
      if (failing(pr)) return ["act", L("自分の PR のチェックが失敗している", "your pull request's checks failed")];
      if (pr.decision === "CHANGES_REQUESTED") return ["act", L("修正を求められている", "changes were requested")];
      if (pr.decision === "APPROVED") return ["act", L("承認済み。マージできる", "approved, ready to merge")];
      return ["wait", L("レビュー待ち", "waiting for review")];
    }
    if (this.requested.has(pr.url)) {
      if (pr.draft) return ["watch", L("レビュー依頼はあるが Draft", "review requested, but a draft")];
      if (pr.bot) return ["watch", L("Bot が作った PR", "opened by a bot")];
      if (failing(pr)) return ["wait", L("チェックが失敗している（作者の修正待ち）", "checks failed (the author fixes first)")];
      return ["read", pr.decision === "APPROVED" ? L("レビュー依頼あり（ほかの人は承認済み）", "review requested (others approved)") : this.parent.has(pr.url) ? L("レビュー依頼あり（ベースの PR を先に読む）", "review requested (read its base first)") : L("レビュー依頼あり", "review requested")];
    }
    if (pr.myReview) return pr.pushedAt > pr.myReview.at ? ["read", L("自分のレビュー後に更新された", "updated since your review")] : ["wait", L("レビュー済み。作者の対応待ち", "reviewed, waiting for the author")];
    return ["watch", L("自分への依頼なし", "no request for you")];
  }

  // Whether a pull request matches the search box. Words match the title, number, repository or
  // author; these terms narrow by state: review:required|approved|changes, is:draft, ci:failing|passing,
  // author:<login>, repo:<name>.
  matches(pr, query) {
    for (const word of query.toLowerCase().split(/\s+/).filter(Boolean)) {
      const [key, value] = word.includes(":") ? [word.slice(0, word.indexOf(":")), word.slice(word.indexOf(":") + 1)] : [null, word.replace(/^#/, "")];
      const ok = key === "review" ? ({ required: "REVIEW_REQUIRED", approved: "APPROVED", changes: "CHANGES_REQUESTED" })[value] === pr.decision
        : key === "is" ? (value === "draft" ? pr.draft : value === "open" ? true : false)
        : key === "ci" ? (value === "failing" ? failing(pr) : value === "passing" ? pr.ci === "SUCCESS" : false)
        : key === "author" ? pr.author.toLowerCase() === value.replace(/^@/, "")
        : key === "repo" ? pr.repo.toLowerCase().includes(value)
        : `${pr.title}\n${pr.number ?? pr.head}\n${pr.repo}\n${pr.author}`.toLowerCase().includes(key ? word : value);
      if (!ok) return false;
    }
    return true;
  }

  // The tab's pull requests that the search box and the bots switch let through, in the chosen order.
  shown() {
    const q = this.search.value().trim();
    const by = {
      updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
      new: (a, b) => b.createdAt.localeCompare(a.createdAt),
      old: (a, b) => a.createdAt.localeCompare(b.createdAt),
    };
    return (this.lists[this.tab] ?? []).filter((pr) => (this.showBots || !pr.bot) && (!q || this.matches(pr, q))).sort(by[this.sort] ?? by.updated);
  }

  // The list as drawn: group by group, each group in the chosen order, a stacked pull request right
  // under the one it builds on when both are in the group (`depth` is how far in it is set).
  // Elsewhere it stands on its own and says its base.
  groups() {
    const prs = this.shown();
    return GROUPS.map((g) => {
      const mine = prs.filter((pr) => this.triage(pr)[0] === g.id);
      const here = new Set(mine.map((pr) => pr.url));
      const kids = new Map();
      for (const pr of mine) { const on = this.parent.get(pr.url); if (on && here.has(on.url)) kids.set(on.url, [...(kids.get(on.url) ?? []), pr]); }
      const out = [];
      const walk = (pr, depth) => { out.push({ pr, depth }); for (const k of kids.get(pr.url) ?? []) walk(k, depth + 1); };
      for (const pr of mine) if (!(this.parent.get(pr.url) && here.has(this.parent.get(pr.url).url))) walk(pr, 0);
      return { g, rows: out };
    }).filter((x) => x.rows.length);
  }

  readLists(cx) {
    if (this.loading) return;
    this.loading = true;
    if (this.tab === LOCAL.id) this.readLocal(cx);
    cx.notify();
    cx.spawn(async (cx) => {
      // The Slack threads of the first-pass reviews: a local file, so it never holds the lists up.
      slackThreads().then((map) => { this.threads = map; cx.notify(); }, () => {});
      const asked = Date.now();
      try {
        const tabs = this.tabs().filter((t) => t.query), on = await hosts(), failed = [];
        // Whose comments can be changed here: yours. Asked with each reading until it is known.
        for (const host of on) if (!this.logins[host]) viewerLogin(host).then((login) => { this.logins[host] = login; cx.notify(); }, () => {});
        // A GitHub that can't be read keeps the pull requests it had; the others are read all the same.
        const found = await Promise.all(on.map((host) => Promise.all(tabs.map((t) => searchPrs(host, t.query, t.id.startsWith("my-") ? TAB_LIMIT : 100))).catch((e) => {
          failed.push(`${host}: ${String(e?.message ?? e)}`);
          return tabs.map((t) => { const prs = (this.lists[t.id] ?? []).filter((pr) => hostOf(pr.url) === host); return { prs, total: prs.length }; });
        })));
        this.lists = { ...Object.fromEntries(tabs.map((t, i) => [t.id, found.flatMap((of) => of[i].prs)])), local: this.lists.local ?? [] };
        this.totals = Object.fromEntries(tabs.map((t, i) => [t.id, found.reduce((n, of) => n + of[i].total, 0)]));
        this.listError = failed.length ? failed.join("\n") : null;
        this.relate();
        this.count();
        // The picked one follows its new state, all but the head commit: the lines on screen are those of `sha`,
        // and `latest` is what the head is now. In no list (approved, merged, opened from the map), it is asked
        // for by itself. What was said on it and its checks are read again when they changed, but not after a push:
        // GitHub then gives the comments' lines as they are in the new diff, not in the one on screen.
        // (A branch here is looked at by itself: watchFolder.)
        const was = this.picked, now = was && !was.local && (this.all.get(was.url) ?? await onePr(was.url).catch(() => null));
        if (now && this.picked?.url === was.url) {
          this.picked = { ...now, sha: this.picked.sha, latest: asked > this.headAt ? now.sha : this.picked.latest };
          if (now.sha === this.picked.sha && (now.updatedAt !== was.updatedAt || now.ci !== was.ci)) this.readAgain(this.picked, cx);
        }
        if (!this.picked && this.shown().length) this.openPr(this.groups()[0].rows[0].pr, cx);
        this.listAt = Date.now();
        save("lists", this.lists);
      } catch (e) {
        this.listError = String(e?.message ?? e);
      }
      this.loading = false;
      cx.notify();
    });
  }

  // The branches here, those of the repositories open in Herdr among them.
  readLocal(cx) {
    if (this.readingLocal) return;
    this.readingLocal = true;
    const open = new Set(panes().filter((p) => p.cwd && p.terminal && !p.terminal.includes("/")).map((p) => p.cwd));
    cx.spawn(async (cx) => {
      try { this.lists.local = await local.branches([...open]); save("lists", this.lists); }
      catch (e) { notify({ title: L("ローカルのブランチを読めませんでした", "Could not read the branches here"), body: String(e?.message ?? e).slice(0, 200), level: "warning" }); }
      this.readingLocal = false;
      cx.notify();
    });
  }

  // Whether the folder of the branch shown changed since it was read: then it says so (`latest`), as for a push.
  watchFolder(cx) {
    const pr = this.picked;
    if (!pr?.local || pr.latest || this.diffBusy || !window()?.visible) return;
    cx.spawn(async (cx) => {
      // (A folder that is gone meanwhile is told when it is opened again.)
      const now = await local.glance(pr.dir).catch(() => null);
      if (now && now.stamp !== pr.stamp && this.picked === pr) { pr.latest = now.stamp; cx.notify(); }
    });
  }

  // ---- one pull request ----------------------------------------------------

  // Opens a pull request of the lists, or a branch here as its folder is now.
  openPr(pr, cx) { if (pr.local) this.openFolder(pr.dir, cx); else this.pick(pr, cx); }
  openFolder(dir, cx, file = null) {
    const opening = (this.opening = {});
    cx.spawn(async (cx) => {
      try {
        const pr = await local.branchAt(dir);
        if (this.opening === opening) this.pick({ ...pr, myReview: this.handed[pr.url] ?? null }, cx, file);
      } catch (e) {
        notify({ title: L("ブランチを開けませんでした", "Could not open the branch"), body: String(e?.message ?? e).slice(0, 200), level: "warning" });
      }
      cx.notify();
    });
  }

  // A column of the code view, empty: its file, place, marks, uses, history and search.
  newCol() {
    const col = { code: null, codeAt: 0, codeBusy: false, codeWait: null, codeNote: null, codeScroll: VirtualListScrollHandle.new(), codePlain: ScrollHandle.new(),
      codeH: null, wentTo: null, asked: null, from: null, going: 0, seen: 0, mark: null, markAt: -1, markWord: null, candidates: null, back: [], forward: [],
      findOpen: false, findHits: [], findAt: -1, findKey: null, findInput: InputState.new({ placeholder: "" }) };
    // Typing in a column's search box searches that column, whichever was in use before.
    col.findInput.on("change", (_e, cx) => { this.inCol(col, () => this.runFind(cx)); cx.notify(); });
    col.findInput.on("submit", (e, cx) => { this.inCol(col, () => this.stepFind(e?.shift ? -1 : 1, cx)); cx.notify(); });
    return col;
  }

  // Runs `fn` with `col` as the column in use, then puts the one in use back: work that finishes
  // later (a file read, a lookup) lands in the column that asked for it. Nothing when it was closed.
  inCol(col, fn) {
    const at = this.cols.indexOf(col);
    if (at < 0) return undefined;
    const before = this.colAt;
    this.colAt = at;
    try { return fn(); } finally { this.colAt = Math.min(before, this.cols.length - 1); }
  }

  // Makes column `k` the one in use (a press in it); a selection in the other one is let go.
  useCol(k) {
    if (this.colAt === k || !this.cols[k]) return;
    this.colAt = k;
    if (this.sel?.side === "code") this.sel = null;
  }

  // Cmd+click on a file in the code view: it opens in a second column on the right (made the first time).
  openSide(path, cx) {
    if (this.cols.length < 2) this.cols.push(this.newCol());
    this.useCol(1);
    this.back = []; this.forward = []; this.candidates = null;
    this.openCode(path, cx);
  }

  closeSide() {
    if (this.cols.length < 2) return;
    this.cols.length = 1;
    this.colAt = 0;
    if (this.sel?.side === "code") this.sel = null;
  }

  // The pictures of those who wrote `list` (comments), each once.
  avatarsIn(list) { return [...new Set(list.map((c) => this.avatars[plainLogin(c.user)]).filter(Boolean))]; }

  // The details read from GitHub, and the pictures of those who commented, which come a moment later.
  takeDetail(pr, detail, cx) {
    this.detail = detail;
    if (pr.local) return;
    cx.spawn(async (cx) => {
      const avatars = await avatarsOf(hostOf(pr.url), detail.avatars);
      if (this.picked?.url === pr.url) { this.avatars = avatars; cx.notify(); }
    });
  }

  // Reads a pull request's details again after something was sent, changed or deleted there, by you or by others.
  // The write itself went through: a failure here says only that.
  async readAgain(pr, cx) {
    try {
      const detail = await prDetail(pr);
      if (this.picked?.url !== pr.url) return;
      this.detailNote = null;
      if (detail.body !== this.detail?.body) this.loadPics(pr, detail.body, cx);
      this.takeDetail(pr, detail, cx);
      const rows = this.rows, mid = this.diffScroll.offset().y > 0 ? this.rowAt(this.diffScroll.viewport_size().height / 2)?.i : null;
      this.rebuild();
      // What is kept by row (the line last pressed, the comment jumped to, the selection, the line being read)
      // moves along with it: comments may stand above it now.
      const id = (r) => r.comment?.id ?? r.draft ?? r.finding ?? r.left ?? r.right ?? r;
      const at = (i) => { const k = rows[i] ? this.rows.findIndex((r) => r.kind === rows[i].kind && id(r) === id(rows[i])) : -1; return k < 0 ? null : k; };
      this.diffAt = at(this.diffAt);
      this.jumped = at(this.jumped);
      if (this.sel && this.sel.side !== "code") {
        const from = at(this.sel.a.row), to = at(this.sel.b.row);
        this.sel = from == null || to == null ? null : { ...this.sel, a: { ...this.sel.a, row: from }, b: { ...this.sel.b, row: to } };
      }
      const read = at(mid);
      if (read != null && read !== mid) this.diffScroll.scroll_to_item(read, "center");
      // The search keeps its matches by row, too: the next Enter looks again.
      if (this.view !== "code") this.findKey = null;
      cx.notify();
    } catch (e) {
      notify({ title: L("コメントを読み直せませんでした", "Could not read the comments again"), body: L(`${pr.repoName} #${pr.number} の画面は古いままです。開き直してください。`, `${pr.repoName} #${pr.number} still shows the old ones: open it again.`) + `\n${String(e?.message ?? e).slice(0, 160)}`, level: "warning" });
    }
  }

  // A pull request another screen asked for (the map's PR chips: `pr-review.open` = { url, at }, or { dir, at }).
  // Only a fresh ask counts, so a reload doesn't open it again. One not in the lists (merged, or
  // neither yours nor asked of you) is read on its own.
  openAsked(cx) {
    const ask = shared("pr-review.open");
    if (!ask || ask.at <= (this.openedAt ?? 0) || Date.now() - ask.at >= 60000) return;
    this.openedAt = ask.at;
    // (`dir`: a folder, for its branch.)
    if (ask.dir) { cx.timer.after(0, (cx) => this.openFolder(ask.dir, cx)); return; }
    // Picked after this render: picking makes input states and scroll handles, which a render can't.
    cx.timer.after(0, (cx) => cx.spawn(async (cx) => {
      try {
        const pr = this.all?.get(ask.url) ?? await onePr(ask.url);
        if (this.openedAt === ask.at) { this.pick(pr, cx); cx.notify(); }
      } catch (e) {
        notify({ title: L("PR を開けませんでした", "Could not open the pull request"), body: String(e?.message ?? e).slice(0, 200), level: "warning" });
      }
    }));
  }

  // Opens a pull request, at its file `file` when it has it, else at the first one not viewed.
  pick(pr, cx, file = null) {
    this.opening = null;
    this.keepUnsent();
    this.askLines = [];
    if (this.picked) this.summaries[this.picked.url] = this.reviewBody.value();
    this.reviewBody.set_value(this.summaries[pr.url] ?? "");
    this.cols = [this.newCol()];
    this.colAt = 0;
    this.picked = pr;
    this.revealPick = true;
    this.view = "diff";
    this.diffAt = null;
    this.mark = null;
    this.code = null;
    this.codeNote = null;
    this.back = [];
    this.forward = [];
    this.candidates = null;
    this.detail = null;
    this.pics = null;
    this.openResolved = new Set();
    this.research = null;
    this.researchError = null;
    this.openFindings = new Set();
    this.tests = null;
    this.testsRows = null;
    this.diffText = null;
    this.files = this.whole = [];
    this.part = null;
    this.file = null;
    this.note = null;
    this.detailNote = null;
    this.headAt = Date.now();
    this.viewedOn = null;
    this.compose = null;
    this.confirm = null;
    this.sendError = null;
    if (this.side === "merge") { if (pr.mine && !pr.local) loadMerge(this, pr, cx); else this.side = null; }
    this.diffBusy = true;
    this.rebuild();
    cx.notify();
    cx.spawn(async (cx) => {
      const still = () => this.picked?.url === pr.url;
      // What the agent found earlier for this head commit, if it was asked.
      const readFound = (pr) => {
        const now = () => still() && this.picked.sha === pr.sha;
        readResearch(pr).then((r) => { if (now() && r) { this.research = r; this.rebuild(); cx.notify(); } }, (e) => { if (now()) { this.researchError = String(e?.message ?? e); cx.notify(); } });
      };
      readFound(pr);
      // The details and the diff arrive separately: one failing leaves the other.
      readerOf(pr).prDetail(pr).then((detail) => {
        if (!still()) return;
        this.takeDetail(pr, detail, cx);
        this.loadPics(pr, detail.body, cx);
        this.rebuild();
        cx.notify();
      }, (e) => { if (still()) { this.detailNote = String(e?.message ?? e); cx.notify(); } });
      // The list may be minutes old: its state now, with the head commit, is asked for along with the diff.
      const fresh = pr.local ? null : onePr(pr.url).catch(() => null);
      // GitHub's Viewed marks come with the diff, so the first file shown is the first one not viewed.
      const viewed = readerOf(pr).viewedFiles(pr).then((v) => v, (e) => ({ error: String(e?.message ?? e) }));
      try {
        const diff = await readerOf(pr).prDiff(pr, (text) => { if (still()) { this.note = text; cx.notify(); } });
        if (!still()) return;
        const v = await viewed, now = await fresh;
        if (!still()) return;
        const moved = now && now.sha !== this.picked.sha;
        if (now) this.picked = { ...this.picked, ...now };
        if (moved) { this.research = null; readFound(this.picked); }
        this.viewedOn = v.error ? null : { url: pr.url, id: v.id, viewed: v.viewed };
        this.diffText = diff;
        const { files, cut } = parseDiff(diff);
        this.files = this.whole = files;
        this.note = [
          cut ? L(`差分が長いため、先頭 ${MAX_LINES.toLocaleString()} 行までを表示しています。続きは GitHub で見てください。`, `The diff is long: its first ${MAX_LINES.toLocaleString()} lines are shown. The rest is on GitHub.`) : null,
          v.error ? `${L("Viewed の印を GitHub から読めませんでした", "Could not read the Viewed marks from GitHub")}: ${v.error}` : null,
        ].filter(Boolean).join("\n") || null;
        this.file = (this.files.find((f) => f.path === file) ?? this.files.find((f) => !this.isViewed(f)) ?? this.files[0])?.path ?? null;
        this.placeDrafts();
        this.rebuild();
        this.warmGo(this.picked, cx);
      } catch (e) {
        if (still()) this.note = String(e?.message ?? e);
      }
      if (still()) { this.diffBusy = false; cx.notify(); }
    });
  }

  // ---- a part of the changes (part.js) -------------------------------------

  // Shows one commit's changes, those since your last review (`commit` null), or with `part` null the whole
  // again. What was shown stays until they are read.
  showPart(part, cx) {
    const pr = this.picked, last = this.part;
    if (!part && !last) return;
    this.part = part;
    if (!part) { if (this.files !== this.whole) this.takeFiles(this.whole); return; }
    cx.spawn(async (cx) => {
      let got = null, error = null;
      try { got = await partFiles(pr, part.commit, this.whole); } catch (e) { error = String(e?.message ?? e); }
      if (this.part !== part) return;
      if (error) { this.part = last?.files ? last : null; notify({ title: L("この範囲の差分を読めませんでした", "Could not read these changes"), body: error.slice(0, 200), level: "warning" }); }
      else { Object.assign(part, got); this.takeFiles(part.files); }
      cx.notify();
    });
  }

  // These files are the ones shown, at the same one when it is among them.
  takeFiles(files) {
    this.keepUnsent();
    this.files = files;
    if (this.view !== "diff") { this.dropLookups(); this.view = "diff"; }
    if (!files.some((f) => f.path === this.file)) this.file = files[0]?.path ?? null;
    this.diffAt = null;
    this.sel = null;
    this.rowsOf = null;
    this.rebuild();
    this.scrollDiff(0);
  }

  // What changed since your last review can be told: there is one, on a commit that isn't the last.
  sinceReview() { const was = this.picked?.myReview?.sha; return Boolean(was && this.whole.length && was !== this.picked.sha); }

  // The commit after (or before) the one shown; from the whole, the first one after your last review.
  stepCommit(by, cx) {
    const list = this.whole.length ? this.detail?.commits ?? [] : [];
    const at = this.part?.commit ? list.findIndex((c) => c.oid === this.part.commit.oid) + by : (list.findIndex((c) => c.oid === this.picked.myReview?.sha) + 1) % (list.length || 1);
    if (list[at]) this.showPart({ commit: list[at] }, cx);
  }

  // The line over the panes while a part of the changes is shown: which, and the way on and back.
  partBar(t) {
    const { commit, files, cut } = this.part, list = this.detail?.commits ?? [], at = commit ? list.findIndex((c) => c.oid === commit.oid) : -1;
    const step = (id, icon, tip, on, go) => div().id(id).size(20).flex_none().flex().items_center().justify_center().rounded(R.sm).opacity(on ? 1 : 0.35)
      .when(on, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(tip).on_click((_e, cx) => { go(cx); cx.notify(); })).child(ico(icon, 12, t.muted));
    const since = () => {
      const k = list.findIndex((c) => c.oid === this.picked.myReview.sha), at = ago(this.picked.myReview.at), after = list.slice(k + 1);
      if (this.picked.local) return L(`エージェントに渡したとき（${at}）から変わったところ`, `What changed since you handed it to the agent (${at})`);
      const mixed = k < 0 || after.some((c) => c.merge) ? L("（ベースの変更が混ざることがあります）", " (the base's changes may be among them)") : "";
      return (k < 0 ? L(`前回のレビュー（${at}）以降。履歴が書き換えられています`, `Since your review (${at}). The history was rewritten`)
        : L(`前回のレビュー（${at}）以降のコミット ${after.length} 件`, `${after.length} commit(s) since your review (${at})`)) + mixed;
    };
    return h_flex().id("part-bar").h(28).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).bg(t.accent + "14").text_size(12)
      .tooltip(L("行コメントは、いまの PR の差分にも残っている行にだけ付けられます。あとのコミットで変わった行には ＋ が出ません。", "Comments go only on lines the pull request's diff still has: a line changed by a later commit shows no +."))
      .when(Boolean(commit), (e) => e.child(h_flex().flex_none().gap(2).items_center()
        .child(step("part-prev", "chevron-left", withKey(L("前のコミット", "Previous commit"), "prev-commit"), at > 0, (cx) => this.stepCommit(-1, cx)))
        .child(step("part-next", "chevron-right", withKey(L("次のコミット", "Next commit"), "next-commit"), at < list.length - 1, (cx) => this.stepCommit(1, cx))))
        .child(div().flex_none().text_color(t.muted).child(`${at + 1} / ${list.length}`))
        .child(div().flex_none().font_family(settings().font_family ?? "JetBrains Mono").text_size(11).text_color(t.muted).child(commit.oid.slice(0, 7))))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(commit ? commit.title : since()))
      .when(Boolean(commit?.merge), (e) => e.child(div().flex_none().text_size(11).text_color(t.muted).child(L("マージ（この PR のファイルだけ）", "Merge (this pull request's files only)"))))
      .when(!files, (e) => e.child(div().flex_none().text_size(11).text_color(t.accent).child(L("読み込み中…", "Reading…"))))
      .when(files?.length === 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.muted).child(L("変わったファイルはありません", "No files changed"))))
      .when(Boolean(cut), (e) => e.child(div().flex_none().text_size(11).text_color(t.blocked).child(L(`先頭 ${MAX_LINES.toLocaleString()} 行まで`, `First ${MAX_LINES.toLocaleString()} lines`))))
      .child(div().id("part-off").flex_none().h(20).px(8).flex().items_center().rounded(R.sm).border(1).border_color(t.border).text_size(11).text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.showPart(null, cx); cx.notify(); }).child(L("PR 全体に戻る", "Whole pull request")));
  }

  // ---- the code view --------------------------------------------------------

  // Between the diff and the code, at the same place: the code opens on the file and line the diff
  // shows (the line last clicked), and the diff opens on the file and line the code shows, when
  // that file is in the pull request and the line is in its diff (else the nearest line that is).
  toggleCode(cx) {
    if (!this.picked) return;
    if (this.view === "code") {
      this.dropLookups();
      this.view = "diff";
      const path = this.code?.path;
      if (path && this.files.some((f) => f.path === path)) {
        if (path !== this.current()?.path) { this.file = path; this.keepUnsent(); this.rebuild(); }
        const at = this.rowOfHeadLine(this.codeAt + 1);
        if (at >= 0) this.land("diffAt", at, (r) => r?.side === "RIGHT");
      }
      return;
    }
    this.keepUnsent();
    const file = this.current();
    if (!file) return;
    const line = this.headLineOf(this.diffHere());
    if (this.code?.path === file.path && line == null) { this.view = "code"; return; }
    this.openCode(file.path, cx, { line });
  }

  // The row of the diff you are at: the one last clicked, else the marked name's, else the first
  // (whose head line is the file's first changed line).
  diffHere() {
    return this.diffAt ?? (this.markAt >= 0 ? this.markAt : 0);
  }

  // The line at the head commit a row of the diff stands for (an added or unchanged line), or null.
  rightLine(r) {
    if (!r) return null;
    if (r.kind === "pair") return r.right?.side === "RIGHT" ? r.right.line : null;
    return r.side === "RIGHT" && r.line != null ? r.line : null;
  }

  // The head line at row `i` of the diff: that row's, else the next row's that has one (a removed
  // line stands where the line after it is now), else the one before. Null without a row.
  headLineOf(i) {
    if (i == null) return null;
    for (let j = i; j < this.rows.length; j++) { const l = this.rightLine(this.rows[j]); if (l != null) return l; }
    for (let j = i - 1; j >= 0; j--) { const l = this.rightLine(this.rows[j]); if (l != null) return l; }
    return null;
  }

  // The row of the diff showing head line `n`, or the one nearest to it; -1 when no row has a head line.
  rowOfHeadLine(n) {
    let best = -1, gap = Infinity;
    this.rows.forEach((r, i) => { const l = this.rightLine(r); if (l != null && Math.abs(l - n) < gap) { best = i; gap = Math.abs(l - n); } });
    return best;
  }

  // The tests as a list of cases in `scope` (tests.js), or back to the diff when they are shown so.
  toggleTests(scope) {
    if (!this.picked) return;
    this.keepUnsent();
    if (this.view === "tests" && (this.tests?.scope === "file") === (scope === "file")) { this.view = "diff"; return; }
    showTests(this, scope);
  }

  // From the list of cases: to lines `line`..`end` of `path` (`side` LEFT for lines only the base has).
  // The diff when it shows them, at the first changed one; else the code view at `line` (a case the
  // pull request didn't touch). A null line: the file's diff.
  jumpToLine(path, line, side, cx, end = line) {
    const f = this.files.find((x) => x.path === path);
    const inRange = (r) => r?.side === side && r.line >= line && r.line <= end;
    if (f && (line == null || f.rows.some(inRange))) {
      this.keepUnsent();
      this.view = "diff";
      if (this.file !== path) { this.file = path; this.rebuild(); }
      if (line == null) { this.diffAt = 0; this.scrollDiff(0); return; }
      const parts = (r) => (r.kind === "pair" ? [r.left, r.right] : [r]);
      let at = this.rows.findIndex((r) => parts(r).some((x) => inRange(x) && (x.kind === "+" || x.kind === "-")));
      if (at < 0) at = this.rows.findIndex((r) => parts(r).some(inRange));
      if (at >= 0) this.land("diffAt", at, inRange);
      return;
    }
    if (side !== "RIGHT" || line == null) return;
    this.keepUnsent();
    this.back = [];
    this.forward = [];
    this.candidates = null;
    this.openCode(path, cx, { line });
  }

  // Opens one file of the pull request (at its head commit) in the code view, colored line by line.
  // `line` (from 1) is put in the middle and becomes the current line; `name` is marked.
  openCode(path, cx, { line = null, name = null } = {}) {
    const pr = this.picked;
    const col = this.cols[this.colAt];
    // The file asked for last is the one shown, whichever is read first.
    const opening = col.opening = {};
    this.view = "code";
    this.codeBusy = true;
    this.codeWait = L(`${path.split("/").pop()} を読み込んでいます…`, `Reading ${path.split("/").pop()}…`);
    this.codeNote = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const still = () => this.picked?.url === pr.url && this.cols.includes(col) && col.opening === opening;
      let raw = null, failed = null;
      try { raw = await fileAt(pr, path); } catch (err) { failed = err; }
      if (!still()) return;
      this.inCol(col, () => this.showCode(path, raw, failed, { line, name }, cx));
      cx.notify();
    });
  }

  // The file read for the column in use goes on screen, at `line`, with `name` marked.
  showCode(path, raw, failed, { line, name }, cx) {
    {
      try {
        if (failed) throw failed;
        if (raw.includes("\0")) throw new Error(L("バイナリのファイルは表示できません。", "A binary file can't be shown."));
        const text = raw.length > MAX_CODE ? `${raw.slice(0, MAX_CODE)}\n${L("…（長いファイルのため、ここまでを表示しています）", "… (a long file: shown up to here)")}` : raw;
        let widest = 0;
        const rows = text.replace(/\n$/, "").split("\n").map((l) => {
          const line = expandTabs(l);
          widest = Math.max(widest, textWidth(line));
          return { kind: " ", text: line };
        });
        this.code = { path, rows, width: Math.max(300, widest + HIT_W + 80) };
        this.colorFile(this.code);
        if (name) this.mark = name;
        this.codeAt = line != null ? Math.min(rows.length - 1, Math.max(0, line - 1)) : 0;
        this.scrollCode(this.codeAt, line != null ? "center" : "top");
        if (line != null) this.ensureBlame(cx);
      } catch (err) {
        this.codeNote = String(err?.message ?? err);
      }
      this.codeBusy = false;
    }
  }

  // Where you are now, to come back to: in the code, the file, the current line and the marked name;
  // in the diff, the file, the row last clicked (its number, and what it shows: the numbers are others in one column
  // than in two) and the marked name.
  place() {
    if (this.view !== "code") {
      const f = this.current(), row = this.diffHere();
      return f ? { view: "diff", file: f.path, row, shown: shownOn(this.rows[row], this.halves[this.diffAt == null ? "markAt" : "diffAt"]), mark: this.mark } : null;
    }
    return this.code ? { view: "code", path: this.code.path, line: this.codeAt + 1, mark: this.mark } : null;
  }

  // Lets go of the lookups still running (F12, Shift+F12): you went elsewhere, so their answers don't move you.
  dropLookups() {
    this.defToken = (this.defToken ?? 0) + 1;
    this.refsToken = (this.refsToken ?? 0) + 1;
    this.codeBusy = false;
  }

  // Goes to a place `place()` gave.
  goTo(to, cx) {
    this.dropLookups();
    this.candidates = null;
    if (to.view !== "diff") { this.openCode(to.path, cx, { line: to.line, name: to.mark }); return; }
    this.view = "diff";
    if (to.file !== this.current()?.path && this.files.some((f) => f.path === to.file)) { this.file = to.file; this.keepUnsent(); this.rebuild(); }
    this.mark = to.mark;
    const at = this.rowOf(to.shown);
    this.land("diffAt", at >= 0 ? at : Math.max(0, Math.min(to.row, this.rows.length - 1)), (r) => at < 0 || r === to.shown);
  }

  // A click on a line of code makes it the current line and marks the name under the pointer.
  pressCode(i) {
    const row = this.code?.rows[i];
    if (!row) return;
    this.codeAt = i;
    const word = this.pressX == null ? null : wordAtX(row.text, this.pressX - CODE_X0);
    const name = word?.name ?? null;
    this.markWord = word && { ...word, nth: placeOf(row.text, name, word.start) };
    this.mark = name;
    this.markAt = -1;
  }

  // F12: to where the marked name (click a name to mark it) is defined, from the code or the diff.
  // From the diff without a marked name, the code of the line last clicked opens. Either way the
  // place left is kept, so Ctrl+- comes back to it -- to the diff too.
  goDefinition(cx) {
    const pr = this.picked;
    if (!pr) return;
    const inDiff = this.view !== "code";
    const fromPath = inDiff ? this.current()?.path : this.code?.path;
    if (!fromPath) { if (!inDiff) this.codeNote = L("左のファイル一覧から、開くファイルを選んでください。", "Pick a file to open in the list on the left."); return; }
    const from = this.place();
    const here = inDiff ? this.headLineOf(this.diffHere()) : from.line;
    const name = this.mark;
    if (!name) {
      if (!inDiff) { this.codeNote = L("名前をクリックしてハイライトしてから、F12 を押してください。", "Click a name to highlight it, then press F12."); return; }
      this.back.push(from);
      this.forward = [];
      this.candidates = null;
      this.openCode(fromPath, cx, { line: here });
      return;
    }
    // Said where you are: the code view shows its own note, the diff a notification.
    // The answer lands in the column F12 was pressed in.
    const col = this.cols[this.colAt];
    const say = (text) => { if (inDiff) notify({ title: L("定義へ移れません", "Can't go to the definition"), body: text, level: "info" }); else col.codeNote = text; };
    this.codeBusy = true;
    this.codeWait = /\.go$/.test(fromPath) ? L(`「${name}」の定義を gopls で探しています…`, `Finding where ${name} is defined, with gopls…`) : L(`「${name}」の定義を探しています…`, `Finding where ${name} is defined…`);
    this.codeNote = null;
    cx.notify();
    const word = this.markWord?.name === name ? this.markWord : null;
    const token = this.defToken = (this.defToken ?? 0) + 1;
    const mine = () => this.picked?.url === pr.url && this.defToken === token && this.cols.includes(col);
    const go = (d, candidates = null) => this.inCol(col, () => {
      this.back.push(from);
      this.forward = [];
      this.candidates = candidates;
      this.openCode(d.path, cx, { line: d.line, name });
    });
    cx.spawn(async (cx) => {
      // Go: gopls says by type where the name is defined. Only when it can't (not installed, the
      // code doesn't load) does the search by spelling below stand in, and that is said. An RPC
      // defined in generated gRPC code goes on to the service's method that answers it, and a method of
      // an interface to its implementation; the definition by type stays one of the candidates.
      let why = null;
      if (/\.go$/.test(fromPath)) {
        try {
          const defs = await goplsDefinition(pr, name, fromPath, here, word?.nth ?? 1);
          if (!mine()) return;
          const others = defs.filter((d) => !(d.path === fromPath && d.line === here));
          if (!defs.length) say(L(`「${name}」の定義は、このリポジトリの外（標準ライブラリかモジュール）にあります。`, `${name} is defined outside this repository (the standard library or a module).`));
          else if (!others.length) say(L(`「${name}」の定義はここです。`, `${name} is defined here.`));
          else { go(others[0], others.length > 1 ? { name, defs: others, at: 0 } : null); return; }
          col.codeBusy = false;
          cx.notify();
          return;
        } catch (err) {
          if (!mine()) return;
          why = String(err?.message ?? err);
        }
      }
      try {
        // A name clicked right after a `.` is a member: no variable of a function is what it means.
        const member = Boolean(word?.member);
        const all = await definitions(pr, name, fromPath, { member });
        // The definition the current line already is, is not a place to go.
        const defs = all.filter((d) => !(d.path === fromPath && d.line === here));
        if (!mine()) return;
        if (why) notify({ title: L("定義を型で確かめられませんでした（名前の検索で移ります）", "Could not find the definition by type (going by the name's spelling)"), body: why, level: "warning" });
        if (!defs.length) say(all.length ? L(`「${name}」の定義はここです。`, `${name} is defined here.`) : L(`「${name}」の定義が、このリポジトリの中に見つかりません（外部のライブラリか、探し方に合わない書き方です）。`, `No definition of ${name} in this repository (an outside library, or written in a way the search doesn't know).`));
        else { go(defs[0], defs.length > 1 ? { name, defs, at: 0 } : null); return; }
      } catch (err) {
        say(String(err?.message ?? err));
      }
      col.codeBusy = false;
      cx.notify();
    });
  }

  // Shift+F12: to the places the marked name is used, from the code or the diff. The uses are listed
  // over the code (the nearest first) and the first one after where you are opens; pressing it again
  // goes on to the next use. The place left is kept, so Ctrl+- comes back to it.
  goReferences(cx) {
    const pr = this.picked;
    if (!pr) return;
    const inDiff = this.view !== "code";
    const col = this.cols[this.colAt];
    const say = (text) => { if (inDiff) notify({ title: L("参照へ移れません", "Can't go to the uses"), body: text, level: "info" }); else col.codeNote = text; };
    const name = this.mark;
    if (!name) { say(L("名前をクリックしてハイライトしてから、Shift+F12 を押してください。", "Click a name to highlight it, then press Shift+F12.")); return; }
    // Pressed again on the same name: the next use in the list.
    const c = this.candidates;
    if (!inDiff && c?.kind === "refs" && c.name === name && c.defs.length > 1) { this.pickCandidate((c.at + 1) % c.defs.length, cx); return; }
    const fromPath = inDiff ? this.current()?.path : this.code?.path;
    if (!fromPath) { say(L("左のファイル一覧から、開くファイルを選んでください。", "Pick a file to open in the list on the left.")); return; }
    const from = this.place();
    const here = inDiff ? this.headLineOf(this.diffHere()) : from.line;
    // For Go the quick list (the word, outside strings and comments) is checked by type with gopls
    // afterwards, and replaced by its answer; `token` keeps a late answer off a newer lookup.
    const byType = /\.go$/.test(fromPath);
    const token = this.refsToken = (this.refsToken ?? 0) + 1;
    const mine = () => this.picked?.url === pr.url && this.refsToken === token && this.cols.includes(col);
    const notHere = (d) => !(d.path === fromPath && d.line === here);
    // The first use after this line in this file, else the nearest one listed.
    const firstOf = (list) => { const next = list.findIndex((d) => d.path === fromPath && here != null && d.line > here); return next >= 0 ? next : 0; };
    const show = (list, at, extra) => {
      if (!this.candidates || this.candidates.token !== token) { this.back.push(from); this.forward = []; }
      this.candidates = { kind: "refs", token, name, defs: list, at, ...extra };
      this.openCode(list[at].path, cx, { line: list[at].line, name });
    };
    this.codeBusy = true;
    this.codeWait = L(`「${name}」の使用箇所を探しています…`, `Finding where ${name} is used…`);
    this.codeNote = null;
    cx.notify();
    const nth = this.markWord?.name === name ? this.markWord.nth ?? 1 : 1;
    // Each step after a wait runs in the column Shift+F12 was pressed in.
    cx.spawn(async (cx) => {
      let found = null, error = null;
      try { found = await references(pr, name, fromPath); } catch (err) { error = err; }
      if (!mine()) return;
      this.inCol(col, () => {
        let opened = false;
        if (error) say(String(error?.message ?? error));
        else {
          const { refs, total } = found;
          const others = refs.filter(notHere);
          if (others.length) { show(others, firstOf(others), { total: total - (refs.length - others.length), checking: byType }); opened = true; }
          else if (!byType) say(refs.length ? L(`「${name}」が使われているのは、ここだけです。`, `${name} is used only here.`) : L(`「${name}」が使われている箇所が、このリポジトリの中に見つかりません。`, `${name} is not used anywhere in this repository.`));
        }
        if (!opened) { this.codeBusy = byType; this.codeWait = L(`「${name}」の使用箇所を gopls で確かめています…`, `Checking the uses of ${name} with gopls…`); }
      });
      cx.notify();
      if (!byType) return;

      let failed = null;
      const precise = await goplsReferences(pr, name, fromPath, here, nth).catch((e) => { failed = String(e?.message ?? e); return null; });
      if (!mine()) return;
      this.inCol(col, () => this.typedRefs({ precise, failed, token, name, notHere, firstOf, show, say }));
      cx.notify();
    });
  }

  // gopls' answer to Shift+F12, for the column in use: it replaces the list by spelling when it can.
  typedRefs({ precise, failed, token, name, notHere, firstOf, show, say }) {
    {
      const c = this.candidates?.token === token ? this.candidates : null;
      if (!c) this.codeBusy = false;
      if (precise == null) {
        // gopls couldn't say (not installed, or the code doesn't load): the word search stands, and why is said.
        if (c) { c.checking = false; c.unchecked = true; c.why = failed; }
        notify({ title: c ? L("参照を型で確かめられませんでした（単語の検索のまま）", "Could not check the uses by type (the word search stands)") : L(`「${name}」の参照が見つかりません`, `No uses of ${name} found`), body: failed ?? "", level: "warning" });
        return;
      }
      const list = precise.filter(notHere);
      if (!list.length) {
        if (c) this.candidates = null;
        say(L(`型で調べると、「${name}」はほかで使われていません。`, `By type, ${name} is not used anywhere else.`));
      } else {
        // Staying on the use shown when gopls lists it too; else to its first.
        const cur = c?.defs[c.at];
        const at = cur ? list.findIndex((d) => d.path === cur.path && d.line === cur.line) : -1;
        if (at >= 0) this.candidates = { ...c, defs: list, at, total: list.length, checking: false, typed: true };
        else show(list, firstOf(list), { total: list.length, checking: false, typed: true });
      }
    }
  }

  // Another of the places a name is defined at, in place of the one shown.
  pickCandidate(i, cx) {
    const c = this.candidates;
    c.at = i;
    this.openCode(c.defs[i].path, cx, { line: c.defs[i].line, name: c.name });
  }

  goBack(cx) {
    const to = this.back.pop();
    if (!to) return;
    const here = this.place();
    if (here) this.forward.push(here);
    this.goTo(to, cx);
  }

  goForward(cx) {
    const to = this.forward.pop();
    if (!to) return;
    const here = this.place();
    if (here) this.back.push(here);
    this.goTo(to, cx);
  }

  // The code view: one column, or two side by side (Cmd+click a file). Each column is drawn with
  // itself in use, so what it shows is its own; a press in a column makes it the one in use.
  codePane(t) {
    if (this.cols.length < 2) return this.codeCol(t, 0);
    // A plain row, so the columns fill its height (h_flex would centre them and let them collapse).
    return div().flex().flex_row().flex_1().min_w(0).min_h(0)
      .child(this.inCol(this.cols[0], () => this.codeCol(t, 0)))
      .child(div().w(1).h_full().flex_none().bg(t.border))
      .child(this.inCol(this.cols[1], () => this.codeCol(t, 1)));
  }

  codeCol(t, k) {
    const c = this.code;
    const col = this.cols[k];
    if (c) drawnAt(col, this.codeList(col).y);
    const two = this.cols.length > 1;
    const lines = k ? `code-lines-${k}` : "code-lines";
    // Two files side by side next to an open pane: the file's name (the folders alone would fill it), with the button that
    // closes the column, has a row of its own.
    const isNarrow = () => (col.colW ?? 800) < BAR_MIN, narrow = isNarrow(), tall = two && narrow;
    const button = (id, label, tip, on, onClick) => div().id(id).flex_none().px(tall ? 4 : 8).h(22).flex().items_center().rounded(4).text_size(12)
      .text_color(on ? t.foreground : t.dim).when(on, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))).tooltip(tip).on_click(onClick).child(label);
    const path = c?.path ?? "", title = div().flex_1().flex_basis(narrow ? 60 : 160).min_w(0).truncate().px(6).font_family(settings().font_family ?? "JetBrains Mono").text_color(t.foreground)
      .when(tall, (el) => el.tooltip(path)).child(tall ? path.split("/").pop() : path);
    const name = narrow ? this.pathOrSel(t, title, 0) : title;
    const close = div().id("code-col-close").flex_none().w(22).h(22).flex().items_center().justify_center().rounded(4).cursor_pointer().hover((s) => s.bg(t.hover))
      .tooltip(L("右の列を閉じる", "Close the right column")).on_click((_e, cx) => { cx.stop_propagation(); this.closeSide(); cx.notify(); }).child(ico("x", 12, t.muted));
    return v_flex().id(`code-col-${k}`).flex_1().min_w(0).min_h(0)
      .on_size_change((size, cx) => { const was = isNarrow(); col.colW = unzoom(size.width); if (isNarrow() !== was) cx.notify(); })
      // The press reaches here after the line under it has seen it, and before any click.
      .on_mouse_down("left", () => this.useCol(k))
      .when(tall, (el) => el.child(h_flex().h(28).flex_none().px(8).gap(4).items_center().text_size(12).child(name).when(k === 1, (e) => e.child(close))))
      .child(this.busyLook(h_flex().h(30).flex_none().px(8).gap(4).items_center().border_b(1).border_color(t.border).text_size(12)
        // With two columns, the one in use is underlined in the accent color: keys act on it.
        .when(two && this.colAt === k, (el) => el.border_b(2).border_color(t.accent))
        .child(button("code-back", L("戻る", "Back"), withKey(L("ジャンプする前の場所へ", "Where you were before the jump"), "back"), this.back.length > 0, (_e, cx) => { this.goBack(cx); cx.notify(); }))
        .child(button("code-forward", L("進む", "Forward"), withKey(L("戻る前の場所へ", "Where you were before going back"), "forward"), this.forward.length > 0, (_e, cx) => { this.goForward(cx); cx.notify(); }))
        // Where there is no room for all of it the hint at the end gives way first, then the path and the name.
        .when(!tall, (el) => el.child(name))
        .when(Boolean(this.mark), (el) => el.child(h_flex().min_w(0).h(22).px(tall ? 4 : 8).items_center().rounded(R.sm).bg(t.accent + "26").font_family(settings().font_family ?? "JetBrains Mono").text_color(t.foreground).child(div().min_w(0).truncate().child(this.mark))))
        .child(this.selChip(t, narrow))
        .when(this.codeBusy, (el) => el.child(this.busyChip(t)))
        .when(!narrow && !this.codeBusy && !this.selRange(), (el) => el.child(div().min_w(0).flex_shrink(1000).truncate().pr(8).text_color(t.dim).child((c?.rows.length ?? 0) <= PLAIN_MAX ? L("名前をクリックして F12 で定義へ・ドラッグで文字を選択", "Click a name, F12 for its definition · drag to select text") : L("名前をクリックして F12 で定義へ", "Click a name, F12 for its definition"))))
        .when(k === 1 && !tall, (el) => el.child(close)), t))
      .when(this.findOpen, (el) => el.child(this.findBar(t, col)))
      .when(Boolean(this.candidates), (el) => el.child(h_flex().id("code-candidates").h(30).flex_none().px(8).gap(4).items_center().border_b(1).border_color(t.border).overflow_x_scrollbar().text_size(11)
        .child(div().flex_none().pr(4).text_color(t.muted).child(this.candidates.kind === "refs"
          ? `${L(`「${this.candidates.name}」の参照`, `Uses of ${this.candidates.name}`)} ${this.candidates.at + 1} / ${this.candidates.defs.length}${this.candidates.total > this.candidates.defs.length ? L(`（全 ${this.candidates.total} 件のうち近い順）`, ` (nearest of ${this.candidates.total})`) : ""} · ${this.candidates.typed ? L("型で確認済み", "checked by type") : this.candidates.checking ? L("単語で検索・gopls で型を確認中…", "by word · checking by type with gopls…") : this.candidates.unchecked ? L(`単語で検索（gopls で確かめられませんでした: ${this.candidates.why ?? "理由不明"}）`, `by word (gopls could not check: ${this.candidates.why ?? "unknown"})`) : L("単語で検索（文字列・コメントは除く）", "by word (strings and comments left out)")} · ${L("Shift+F12 で次へ", "Shift+F12 for the next")}:`
          : this.candidates.defs[0]?.via?.kind === "impl"
            ? this.candidates.defs[0].via.service
              ? L(`「${this.candidates.name}」は ${this.candidates.defs[0].via.service} の RPC。呼び出しが届く実装へ移りました（生成コードの定義も選べます）:`, `${this.candidates.name} is an RPC of ${this.candidates.defs[0].via.service}: opened the method a call lands in (the generated definition is here too):`)
              : L(`「${this.candidates.name}」はインターフェースのメソッド。実装へ移りました（${this.candidates.defs.length > 2 ? "ほかの実装と" : ""}インターフェースの定義も選べます）:`, `${this.candidates.name} is an interface's method: opened its implementation (${this.candidates.defs.length > 2 ? "the other implementations and " : ""}the interface are here too):`)
            : L(`「${this.candidates.name}」の定義の候補 ${this.candidates.defs.length} 件:`, `${this.candidates.defs.length} possible definitions of ${this.candidates.name}:`)))
        // A place reached across services says how: a call from another service through the gRPC client,
        // the service's own method the call lands in, or the generated gRPC code an RPC is defined in;
        // a method of an interface, its implementations and the interface's method itself.
        .children(this.candidates.defs.map((d, i) => h_flex().id(`cand-${i}`).flex_none().px(6).h(20).gap(4).items_center().rounded(4)
          .bg(i === this.candidates.at ? t.selected : t.surface).text_color(i === this.candidates.at ? t.foreground : t.muted)
          .cursor_pointer().hover((s) => s.bg(t.hover))
          .tooltip(`${d.path}:${d.line}\n${d.text}${d.via ? `\n${d.via.kind === "rpc" ? L(`${d.via.service} の gRPC クライアント経由で、別のサービスから呼んでいます`, `called from another service through ${d.via.service}'s gRPC client`) : d.via.kind === "gen" ? L(`${d.via.service} の gRPC の生成コード（RPC のインターフェース）`, `${d.via.service}'s generated gRPC code (the RPC's interface)`) : d.via.kind === "iface" ? L("インターフェースのメソッド（型の上での定義）", "the interface's method (the definition by type)") : !d.via.service ? L("インターフェースのメソッドの実装", "an implementation of the interface's method") : L(`${d.via.service} のサーバー側の実装（gRPC の呼び出しが届く所）`, `${d.via.service}'s server method (where a gRPC call lands)`)}` : ""}`)
          .on_click((_e, cx) => { this.pickCandidate(i, cx); cx.notify(); })
          .when(Boolean(d.via), (el) => el.child(div().px(4).rounded(3).bg((d.via.kind === "rpc" ? t.ansi4 : d.via.kind === "gen" || d.via.kind === "iface" ? t.muted : t.ansi5) + "33").text_color(t.foreground).child(d.via.kind === "rpc" ? `gRPC ← ${/^pkg\/([^/]+)/.exec(d.path)?.[1] ?? L("別のサービス", "another service")}` : d.via.kind === "gen" ? L("生成コード", "generated") : d.via.kind === "iface" ? L("インターフェース", "interface") : L("実装", "impl"))))
          .child(`${d.path.split("/").slice(-3).join("/")}:${d.line}`)))))
      .when(Boolean(this.codeNote), (el) => el.child(div().px(12).py(6).flex_none().text_size(12).text_color(t.blocked).child(this.codeNote)))
      .child(div().id(k ? `code-area-${k}` : "code-area").flex_1().min_h(0).relative()
        .on_size_change((size, cx) => { const was = col.codeH; col.codeH = unzoom(size.height); col.codeW = unzoom(size.width); if (this.keepCode(col, was)) cx.notify(); })
        .when(Boolean(c), (el) => el
          .child(div().id("code-x").absolute().inset_0().overflow_x_scrollbar().font_family(settings().font_family ?? "JetBrains Mono").text_size(12)
            // Where the press lands across the lines (the list reports only which line).
            .child(div().id("code-content").w_full().min_w(c.width).h_full().on_mouse_down("left", (e, cx) => { this.pressX = unzoom(e.local_position?.x) ?? null; this.hideHover(cx); })
              .on_mouse_move((e, cx) => { const p = localOf(e); if (p) this.hoverMove("code", p, 0, col, cx); })
              .on_hover((on, cx) => { if (!on) this.hideHover(cx); })
              .on_scroll_wheel((_e, cx) => { wheeledAt(col, this.codeList(col).y); this.hideHover(cx); })
              .on_mouse_up("left", (_e, cx) => { if (this.sel?.active) { this.endSel(); cx.notify(); } })
              // A file of up to PLAIN_MAX lines is drawn whole, so a drag over its text selects it;
              // a longer one is drawn as a list of what is on screen, where text can't be selected.
              .when(c.rows.length <= PLAIN_MAX, (el) => el.child(v_flex().id(lines).size_full().overflow_y_scroll().track_scroll(this.codePlain)
                .children(c.rows.map((row, i) => this.codeRow(row, i, t).id(`cr-${c.path}-${i}`)
                  .on_mouse_down("left", (e, cx) => { this.useCol(k); this.startSel("code", i, unzoom(e.local_position?.x) ?? 0); cx.notify(); })
                  .on_mouse_move((e, cx) => { const p = localOf(e); if (p && this.moveSel(i, p.x)) cx.notify(); })
                  .on_click((_e, cx) => { if (this.selDone) { this.selDone = false; return; } this.pressCode(i); this.ensureBlame(cx); cx.notify(); })))))
              // The list draws its rows later, on its own: they are drawn for this column then too.
              .when(c.rows.length > PLAIN_MAX, (el) => el.child(v_virtual_list(lines, c.rows.length, ROW_H, (i) => `${c.path}-${i}`,
                (range) => this.inCol(col, () => c.rows.slice(range.start, range.end).map((row, j) => this.codeRow(row, range.start + j, t))) ?? [])
                .on_item_click((key, cx) => { this.pressCode(Number(key.slice(key.lastIndexOf("-") + 1))); this.ensureBlame(cx); cx.notify(); })
                .track_scroll(this.codeScroll).size_full()))))
          .child(Scrollbar.vertical(lines).viewport_from_layout().absolute().inset_0())
          .children([this.hoverPop(t, "code", col, col.codeW ?? 0, col.codeH ?? 0)].filter(Boolean)))
        .when(!c && !this.codeBusy && !this.codeNote, (el) => el.child(div().absolute().top(10).left(14).text_size(12).text_color(t.dim).child(L("左のファイル一覧から、開くファイルを選んでください。", "Pick a file to open in the list on the left.")))));
  }

  // One line of the code view: its number and its colored text, with the part selected. The current
  // line also says who last changed it, when and in which commit (as GitLens does).
  codeRow(row, i, t) {
    return h_flex().w_full().h(ROW_H).flex_none().gap(12).when(i === this.codeAt, (e) => e.bg(t.selected))
      .child(div().w(48).flex_none().text_right().text_color(i === this.codeAt ? t.foreground : t.dim).child(String(i + 1)))
      .child(h_flex().flex_1().min_w(0).whitespace_nowrap().overflow_hidden().when((this.code?.rows.length ?? 0) <= PLAIN_MAX, (e) => e.cursor_text())
        .children(this.codeLine(row.segs ?? [{ text: row.text, kind: null }], t, this.selIn("code", i)))
        .when(i === this.codeAt, (e) => e.child(this.blameTag(t, (this.code?.rows.length ?? 0) > PLAIN_MAX))));
  }

  // The current line's last change, from `git blame` at the pull request's head commit. Looked up
  // once per line, when a line becomes the current one.
  blameKey() {
    return this.picked && this.code ? `${this.picked.sha}|${this.code.path}|${this.codeAt + 1}` : null;
  }

  ensureBlame(cx) {
    const key = this.blameKey(), pr = this.picked, path = this.code?.path, line = this.codeAt + 1;
    if (!key || this.blames.has(key)) return;
    this.blames.set(key, { pending: true });
    cx.spawn(async (cx) => {
      try { this.blames.set(key, (await blameLine(pr, path, line)) ?? { none: true }); }
      catch (e) { this.blames.set(key, { error: String(e?.message ?? e) }); }
      cx.notify();
    });
  }

  // In a long file the lines are a virtual list's rows, which can't have handlers of their own
  // (registering one there throws, and the whole list goes blank): the tag is plain text there.
  blameTag(t, inList = false) {
    const b = this.blames.get(this.blameKey());
    if (!b || b.pending) return div();
    const base = div().id("blame").flex_none().pl(32).text_size(11).text_color(t.dim);
    if (b.error) return base.child(b.error);
    if (b.none) return base.child(L("この行の履歴はありません", "No history for this line"));
    // A commit of this pull request is said so: it is the change under review.
    if (this.picked.changed && b.sha === this.picked.sha) return base.child(L("コミットしていない変更", "Not committed"));
    const ours = (this.detail?.commits ?? []).some((c) => b.sha.startsWith(c.oid));
    const url = `${repoUrl(this.picked)}/commit/${b.sha}`;
    const label = `${b.author}, ${ago(b.at)} • ${ours ? (this.picked.local ? L("このブランチ ・ ", "this branch · ") : L("この PR ・ ", "this PR · ")) : ""}${b.summary}`;
    // (GitHub may not have a commit of a branch here.)
    if (inList || (this.picked.local && (ours || !this.picked.web))) return base.child(`${b.sha.slice(0, 7)} ${label}`);
    return base.cursor_pointer().hover((s) => s.text_color(t.muted)).tooltip(`${b.sha.slice(0, 7)} ${b.summary}\n${b.author} · ${new Date(b.at).toLocaleString(L("ja-JP", "en-US"))}\n${L("クリックで GitHub のコミットを開く", "Click to open the commit on GitHub")}`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(url); })
      .child(label);
  }

  // Brings line `i` of the code view into view, however it is drawn now; "center" puts it in the
  // middle of the view (a definition jumped to), "top" at the top.
  scrollCode(i, strategy) {
    const col = this.cols[this.colAt];
    if (strategy === "center" && this.codeList(col).whole) this.centerCode(col, i); else this.askCode(col, i, i, strategy);
  }

  // Line `i` of column `col` to the middle of its view. The whole-file view can only be asked to show a line with the least
  // scrolling: so for the one that is at its top or bottom then. True when it scrolls.
  centerCode(col, i) {
    const { y, h, end, near } = this.codeList(col), to = centered((i + 0.5) * ROW_H, h, end);
    col.wentTo = i;
    if (Math.abs(to - y) < near) return false;
    this.askCode(col, i, to < y ? Math.round(to / ROW_H) : Math.round((to + h) / ROW_H) - 1);
    return true;
  }

  // Asks column `col` to show line `line`, for line `i` to be read: with the least scrolling, or (a longer file) in the middle.
  askCode(col, i, line, strategy) {
    const { area, y, h } = this.codeList(col), top = line * ROW_H;
    // Where it leaves from; nowhere with the line in sight already.
    col.from = top < y || top + ROW_H > y + h ? y : null;
    col.asked = line;
    goesTo(col, i);
    if (strategy === "center") area.scroll_to_item(line, strategy); else area.scroll_to_item(line);
  }

  // The list of column `col`, for placeIn() and those with it.
  codeList(col) {
    const rows = col.code?.rows.length ?? 0, whole = rows <= PLAIN_MAX, area = whole ? col.codePlain : col.codeScroll;
    const end = rows * ROW_H, h = col.codeH ?? 0, last = Math.max(0, end - h), mid = (i) => (i + 0.5) * ROW_H, top = col.asked * ROW_H;
    let y = Math.min(area.offset().y, last);
    // The whole-file view goes to the line it was asked for only after it is laid out, and says so a layout later: seen where it
    // left from, it is where the least scrolling takes it.
    if (whole && col.going && col.from != null && Math.abs(Math.min(col.from, last) - y) < 1) y = Math.max(0, Math.min(top, Math.max(y, top + ROW_H - h), last));
    return { of: col, area, whole, y, h, end, to: mid(col.wentTo ?? 0), near: ROW_H, there: Boolean(col.going) && inSight(y, h, mid(col.asked)) };
  }

  // The code of column `col` shorter or taller (`was`: its height before; none the first time): the line read goes back to its
  // middle, as in the diff (keepPlace). True when it scrolled.
  keepCode(col, was) {
    const list = this.codeList(col), p = was == null ? list.to : placeIn(list, cameFrom(list), was);
    col.seen = list.y;
    return list.end > 0 && this.centerCode(col, Math.min(list.end / ROW_H - 1, Math.floor(p / ROW_H)));
  }

  draftsOf() { return this.drafts[this.picked?.url] ?? []; }
  // GitHub's Viewed mark on a file of the pull request shown.
  // (Not while one commit is shown: the mark is on the whole of what the pull request does to the file.)
  isViewed(file) { return !this.part?.commit && this.viewedOn?.url === this.picked?.url && Boolean(this.viewedOn?.viewed.has(file.path)); }

  // The file the diff shows.
  current() {
    return this.files.find((f) => f.path === this.file) ?? this.files[0] ?? null;
  }

  selectFile(path) {
    this.keepUnsent();
    // A file picked while the tests are shown opens its diff; in one file's cases, another test file's cases.
    if (this.view === "tests" && !(this.tests?.scope === "file" && isGoTest(path))) this.view = "diff";
    this.file = path;
    this.diffAt = null;
    // Its hidden lines could not be read (readFull): asked for again.
    const file = this.current();
    if (file?.full === false) { delete file.full; delete file.fullError; }
    this.rebuild();
    this.scrollDiff(0);
  }

  // The first row after (by 1) or before (by -1) row `from` that passes `test`, round to the other
  // end when there is none that way. -1 when no row passes.
  stepRow(test, by, from) {
    const n = this.rows.length;
    for (let k = 1; k <= n; k++) {
      const i = (((from + by * k) % n) + n) % n;
      if (test(this.rows[i], i)) return i;
    }
    return -1;
  }

  // Where the keys step from: the row last stepped to while it is still in view, else the top of the view.
  stepFrom(by) {
    const tops = this.tops ?? [0], y = this.diffScroll.offset().y, h = this.diffScroll.viewport_size().height;
    const at = this.diffAt;
    if (at != null && tops[at] >= y && tops[at] < y + h) return at;
    const top = this.rowAt(0)?.i ?? 0;
    return by > 0 ? top - 1 : top;
  }

  // The next (or previous) run of changed lines in the shown file: as VS Code's F7.
  stepChange(by) {
    const code = (r) => ["+", "-", " ", "@", "pair"].includes(r?.kind);
    const changed = (r) => r.kind === "+" || r.kind === "-" || (r.kind === "pair" && r.left !== r.right);
    // A run starts at a changed line whose code line above (comments between don't count) is not changed.
    const starts = new Set();
    let before = null;
    this.rows.forEach((r, i) => { if (!code(r)) return; if (changed(r) && !(before && changed(before))) starts.add(i); before = r; });
    const at = this.stepRow((_r, i) => starts.has(i), by, this.stepFrom(by));
    if (at >= 0) this.land("diffAt", at);
  }

  // The next (or previous) finding of the research, file by file in the list's order, then line by
  // line: as VS Code's F8 goes through problems. Shows the findings when they are hidden.
  stepFinding(by) {
    const order = new Map(this.files.map((f, i) => [f.path, i]));
    const found = (this.research?.findings ?? []).filter((f) => order.has(f.path))
      .sort((a, b) => order.get(a.path) - order.get(b.path) || a.line - b.line);
    if (!found.length) return;
    const k = found.findIndex((f) => f.id === this.lastFinding);
    const f = found[k < 0 ? (by > 0 ? 0 : found.length - 1) : (k + by + found.length) % found.length];
    this.lastFinding = f.id;
    this.openFindings.add(f.id);
    if (!this.showResearch) { this.showResearch = true; save("show-research", true); }
    if (f.path !== this.current()?.path) this.selectFile(f.path); else this.rebuild();
    const at = this.rows.findIndex((r) => r.finding?.id === f.id);
    if (at >= 0) { this.diffAt = at; this.scrollDiff(at); }
  }

  // The research button: research the pull request when there is nothing yet (or `again`), else show
  // or hide what was found in the diff.
  pressResearch(again, cx) {
    if (this.researching.has(this.picked?.url)) return;
    if (!this.research || again) this.startResearch(cx);
    else { this.showResearch = !this.showResearch; save("show-research", this.showResearch); this.rebuild(); }
  }

  // The file `by` places after (or before) the shown one, in the order the list has them.
  stepFile(by, cx) {
    const order = this.showable();
    const to = order[order.findIndex((f) => f.path === this.shownFile()?.path) + by];
    if (to) this.showFile(to.path, cx);
  }

  // The pull request's file on screen: the diff's, or the code view's own (none when that is another file
  // of the repository).
  shownFile() { return this.view === "code" ? this.files.find((f) => f.path === this.code?.path) ?? null : this.current(); }
  // The files the view shown can show: a deleted one has no code at the head commit.
  showable() { return this.view === "code" ? this.files.filter((f) => !f.deleted) : this.files; }
  // Goes to a file of the pull request in the view shown, as a click in the tree does.
  showFile(path, cx) {
    if (this.view !== "code") { this.selectFile(path); return; }
    this.back = []; this.forward = []; this.candidates = null;
    this.openCode(path, cx);
  }

  // Colors a file's lines once (kept on the rows), COLOR_MS at a time: draw() goes on with the rest, which
  // stands in the text color until then. `colored` is the work left while there is some, then true.
  colorFile(file) {
    if (!file || file.colored === true) return;
    file.colored ||= this.colors(file);
    const end = Date.now() + COLOR_MS;
    while (Date.now() < end) if (file.colored.next().done) { file.colored = true; return; }
  }

  // The coloring, a line or a pair of lines a step. Each side carries its own open comment or string:
  // removed lines read on the old side, added lines on the new one, unchanged lines on both.
  *colors(file) {
    const lang = languageOf(file.path);
    let oldState = null, newState = null;
    for (const row of file.rows) {
      if (row.kind === "@") { oldState = newState = null; continue; }
      if (!["+", "-", " "].includes(row.kind)) continue;
      if (!lang) { row.segs = [{ text: row.text, kind: null }]; continue; }
      const from = row.kind === "-" ? oldState : newState;
      const { segs, state } = highlightLine(row.text, lang, from);
      row.segs = segs;
      if (row.kind !== "+") oldState = state;
      if (row.kind !== "-") newState = state;
      yield;
    }
    // Removed lines pair with the added lines right after them, in order, for the words that changed.
    for (let k = 0; k < file.rows.length;) {
      if (file.rows[k].kind !== "-") { k++; continue; }
      const dels = [], adds = [];
      while (file.rows[k]?.kind === "-") dels.push(file.rows[k++]);
      while (file.rows[k]?.kind === "+") adds.push(file.rows[k++]);
      for (let j = 0; j < Math.min(dels.length, adds.length); j++) if (dels[j].segs && adds[j].segs) { markChanges(dels[j], adds[j]); yield; }
    }
  }

  // A line's colored pieces, drawn in a row. Three things can lie over the colors: the part selected
  // (`sel`, characters `[from, to)`), every whole use of the marked name (as an editor marks the
  // occurrences of a selection), and what the search bar finds (any case).
  codeLine(segs, t, sel = null) {
    const color = segColors(t);
    const query = this.findQuery();
    // A word a removed or added line changed (markChanges): the line's color, stronger.
    const changedBg = (sign) => (sign === "-" ? t.ansi1 : t.ansi2) + "4d";
    if (!sel && !this.mark && !query) return segs.map((sg) => div().flex_none().when(Boolean(sg.kind), (e) => e.text_color(color[sg.kind])).when(Boolean(sg.changed), (e) => e.bg(changedBg(sg.changed))).child(sg.text));
    // Spans over the line, in characters (code points).
    const text = segs.map((sg) => sg.text).join("");
    const cp = (u16) => [...text.slice(0, u16)].length;
    const marks = [], finds = [];
    if (this.mark) for (const m of text.matchAll(this.markRe())) marks.push([cp(m.index), cp(m.index + m[0].length)]);
    if (query) {
      const low = text.toLowerCase();
      for (let k = low.indexOf(query); k >= 0; k = low.indexOf(query, k + query.length)) finds.push([cp(k), cp(k + query.length)]);
    }
    const within = (spans, a, b) => spans.some(([x, y]) => a >= x && b <= y);
    // The line is cut wherever a color or one of the three starts or ends; each piece knows which lie over it.
    const cuts = new Set([0]);
    let end = 0;
    for (const sg of segs) cuts.add(end += [...sg.text].length);
    for (const [x, y] of [...marks, ...finds, ...(sel ? [[Math.max(0, sel[0]), Math.min(end, sel[1])]] : [])]) { cuts.add(x); cuts.add(y); }
    const at = [...cuts].filter((x) => x >= 0 && x <= end).sort((a, b) => a - b);
    const chars = [...text];
    const kindAt = [], changedAt = [];
    let k = 0;
    for (const sg of segs) for (const _ of sg.text) { changedAt[k] = sg.changed; kindAt[k++] = sg.kind; }
    const out = [];
    for (let j = 0; j + 1 < at.length; j++) {
      const a = at[j], b = at[j + 1];
      if (b <= a) continue;
      const picked = Boolean(sel) && a >= sel[0] && b <= sel[1], found = within(finds, a, b), marked = within(marks, a, b), kind = kindAt[a], changed = changedAt[a];
      out.push(div().flex_none().when(Boolean(kind), (e) => e.text_color(color[kind]))
        .when(picked, (e) => e.bg(t.selection))
        .when(!picked && found, (e) => e.bg(t.ansi3 + "59").rounded(2))
        .when(!picked && !found && marked, (e) => e.bg(t.accent + "4d").rounded(2))
        .when(!picked && !found && !marked && Boolean(changed), (e) => e.bg(changedBg(changed)))
        .child(chars.slice(a, b).join("")));
    }
    return out;
  }

  markRe() {
    return new RegExp(`(?<![A-Za-z0-9_$])${this.mark.replace(/\$/g, "\\$")}(?![A-Za-z0-9_$])`, "g");
  }

  // Whether a line uses the marked name, as a test for many lines.
  markTest() {
    const re = this.markRe();
    return (r) => Boolean(r?.text) && r.text.search(re) >= 0;
  }

  // The rows of the shown file that use the marked name, in order.
  markRows() {
    if (!this.mark) return [];
    const uses = this.markTest();
    return this.rows.map((r, i) => ((r.kind === "pair" ? uses(r.left) || uses(r.right) : ["+", "-", " "].includes(r.kind) && uses(r)) ? i : -1)).filter((i) => i >= 0);
  }

  // To the next (`by` 1) or previous (-1) row that uses the marked name.
  stepMark(by) {
    const rows = this.markRows();
    if (!rows.length) return;
    const now = rows.indexOf(this.markAt);
    this.land("markAt", rows[(now < 0 ? (by > 0 ? 0 : rows.length - 1) : (now + by + rows.length) % rows.length)], this.markTest());
  }

  // A file whose changes are all on one side -- only added lines, or only removed ones (a new or a
  // deleted file among them): there is nothing to set beside them.
  oneSided(file) {
    return Boolean(file) && (file.add === 0 || file.del === 0);
  }

  // Whether the file's two sides can stand side by side: it has two, and there is room for them. (A pane open beside
  // the diff can leave each half a few letters, and the ends of its lines out of sight.)
  twoFit(file) {
    return !this.oneSided(file) && (this.paneW ?? 800) >= SPLIT_MIN;
  }

  setSplit(on) {
    this.split = on;
    save("split", on);
    this.relayout();
  }

  // The row of the diff that shows `x` (shownOn) now, or -1.
  rowOf(x) {
    return x ? this.rows.findIndex((r) => shownOn(r) === x || r.left === x) : -1;
  }

  // The rows built again for another width or layout, where you were in them kept: the row in the middle of the view
  // stays there, and the rows stepped to are found again (long lines wrap elsewhere, a pair becomes two rows). A pair is
  // the line on the half that place is on (`halves`), so what was read on one side is not lost to the other. `was`: how
  // tall the view was, when that changed too.
  relayout(was = this.paneH) {
    const half = this.halves, keep = (k, x) => { half[k] = { "-": "l", "+": "r" }[x.kind] ?? half[k]; };
    const old = this.rows, places = ["diffAt", "markAt", "jumped"].map((k) => [k, shownOn(old[this[k]], half[k])]), on = this.rowWritten(was);
    if (on >= 0) half.view = this.compose.side === "LEFT" ? "l" : "r";
    let mid = on >= 0 ? on : this.rowRead(was).i;
    this.rebuild();
    for (const [k, x] of places) { const at = this.rowOf(x); if (at >= 0) { this[k] = at; keep(k, x); } }
    // A row made anew each time (a heading, the box you write in) can't be found again: the one above it can.
    while (mid > 0 && this.rowOf(shownOn(old[mid], half.view)) < 0) mid--;
    if (mid > 0) { const x = shownOn(old[mid], half.view); keep("view", x); this.scrollDiff(this.rowOf(x)); }
  }

  // The row the comment box is open on (the line, or the last comment of the thread answered) if it was in sight when the
  // view was `was` tall, or -1.
  rowWritten(was) {
    const c = this.compose;
    if (!c) return -1;
    const y = cameFrom(this.diffList());
    const on = (r) => (c.reply ? r.root === c.reply : c.line != null && [r, r.left, r.right].some((x) => x?.line === c.line && x.side === c.side));
    return this.rows.findLastIndex((r, i) => on(r) && this.tops[i + 1] > y && this.tops[i] < y + was);
  }

  // The diff's list, for placeIn() and those with it. (The first row is gone to at the top: its place is the file's start.)
  diffList() {
    const { y } = this.diffScroll.offset(), h = this.diffScroll.viewport_size().height, to = this.midOf(this.rowOf(this.wentTo));
    return { of: this, y, h, end: this.tops[this.tops.length - 1], to, near: 1, there: Boolean(this.going) && inSight(y, h, to) };
  }
  midOf(i) { return i > 0 ? this.tops[i] + this.sizes[i] / 2 : 0; }

  // What was read with the view `was` tall: the place `p` (px down the diff), and the row `i` it is in, or the one next to that
  // where its middle is nearer (in a card so tall that `p` would leave the view with the card's own middle in the view's).
  rowRead(was) {
    const list = this.diffList(), p = placeIn(list, cameFrom(list), was), off = (i) => Math.abs(centered(this.midOf(i), was, list.end) - centered(p, was, list.end));
    const at = this.rowAt(Math.min(p, list.end - 1) - list.y)?.i ?? 0, card = this.sizes[at] > ROW_H && off(at) < Math.min(was, list.h) / 4;
    return { p, i: card ? at : [at, at - 1, at + 1].reduce((a, b) => (off(b) < off(a) ? b : a)) };
  }

  // The view shorter or taller (`was`: its height before), as wide as it was: a pane opened or closed under the diff. The row
  // read goes back to its middle, as far as the file's ends let it. While you write, the row written on stays in sight instead,
  // and the box opening or closing (`boxed`) moves nothing else. True when it scrolled.
  keepPlace(was, boxed) {
    const y = this.diffScroll.offset().y, h = this.diffScroll.viewport_size().height, on = this.rowWritten(was), end = this.tops[this.tops.length - 1];
    if (on >= 0) {
      if (this.tops[on] + ROW_H <= y + h) return false;
      this.diffScroll.scroll_to_item(on);
      return true;
    }
    if (boxed) return false;
    const { p, i } = this.rowRead(was), to = centered(this.midOf(i), h, end), off = (at) => Math.abs(at - centered(p, h, end));
    this.wentTo = shownOn(this.rows[i], this.halves.view);
    this.seen = y;
    // (A tall card's middle can be further from what was read than the view is as it stands.)
    if (Math.abs(to - y) < 1 || off(to) > Math.max(off(y) - 1, ROW_H / 2)) return false;
    this.scrollDiff(i);
    return true;
  }

  // Marks a file read, or unmarks it. Marking the shown file moves on to the next unread one.
  // Marks a file Viewed on GitHub, or takes the mark off; marking the shown file goes on to the next
  // one not viewed. The mark shows at once and is taken back if GitHub refuses it.
  toggleViewed(file, cx) {
    const v = this.viewedOn;
    if (this.part?.commit) { notify({ title: L("コミットの差分では、確認済みにできません", "Can't mark Viewed on one commit"), body: L("GitHub の Viewed は、PR 全体でのファイルの印です。", "GitHub's Viewed is on the whole of the pull request's file."), level: "info" }); return; }
    if (!v || v.url !== this.picked?.url) { notify({ title: L("Viewed の印を付けられません", "Can't mark Viewed"), body: L("GitHub から印を読めていません。PR を開き直してください。", "The marks were not read from GitHub. Open the pull request again."), level: "warning" }); return; }
    const marking = !v.viewed.has(file.path), pr = this.picked;
    if (marking) v.viewed.add(file.path); else v.viewed.delete(file.path);
    cx?.spawn(async (cx) => {
      try { await readerOf(pr).setViewed(pr, v.id, file.path, marking); }
      catch (e) {
        if (marking) v.viewed.delete(file.path); else v.viewed.add(file.path);
        notify({ title: L("Viewed の印を GitHub に送れませんでした", "Could not send the Viewed mark to GitHub"), body: String(e?.message ?? e).slice(0, 200), level: "warning" });
        cx.notify();
      }
    });
    if (marking && file.path === this.shownFile()?.path) {
      const order = this.showable(), at = order.findIndex((f) => f.path === file.path);
      const next = [...order.slice(at + 1), ...order.slice(0, at)].find((f) => !this.isViewed(f));
      if (next) { this.showFile(next.path, cx); return; }
    }
    this.rebuild();
  }

  // The rows the diff pane draws: the shown file's lines -- one column, or before and after side by
  // side -- with the comments on a line (GitHub's and your unsent ones) right under it.
  rebuild() {
    const rows = [], sizes = [];
    const push = (row, size = ROW_H) => { rows.push(row); sizes.push(size); };
    const file = this.current();
    this.file = file?.path ?? null;
    // The places kept among the rows (the marked name's, the comment jumped to) are those of one file.
    const rowsOf = `${this.picked?.url}|${this.file}`;
    if (rowsOf !== this.rowsOf) { this.rowsOf = rowsOf; this.markAt = -1; this.jumped = null; this.halves = {}; }
    this.colorFile(file);
    const threads = (this.detail?.threads ?? []).filter((c) => !c.outdated && c.line != null && c.path === file?.path);
    const drafts = this.draftsOf();
    const placed = new Set(drafts.filter((d) => !d.reply && this.anchored(d)));
    // The comment box is as wide as the diff pane lets it be (not as wide as the longest code line).
    const boxW = this.commentWidth(), narrow = boxW < CHIPS_BESIDE;
    const comment = (row, body) => {
      const lines = formatComment(body, boxW - 20 - (row.draft?.reply ? 24 : 0)), under = narrow && this.hasChips(row);
      push({ ...row, lines, under }, 34 + (under ? CARD_HEAD : 0) + lines.length * COMMENT_LINE);
    };
    const folded = (row) => push({ ...row, under: narrow }, ROW_H + 8 + (narrow ? CARD_HEAD : 0));
    // GitHub's comments, thread by thread, each thread followed by your unsent replies to it. `old`:
    // threads not under their line, which say where they belong (whereOld): on a line the diff no longer
    // has (true), on one it leaves out ("away"), or on the whole file ("whole").
    const threadsOf = (here, old) => {
      for (const root of [...new Set(here.map((c) => c.reply ?? c.id))]) {
        const list = here.filter((c) => (c.reply ?? c.id) === root);
        // A resolved thread is one folded row, unless opened or answered in a draft.
        if (list[0].resolved) {
          const open = this.openResolved.has(root) || drafts.some((d) => d.reply === root);
          folded({ kind: "resolved", root, list, open, old });
          if (!open) continue;
        }
        for (const c of list) comment({ kind: "thread", comment: c, root, old, list: c === list[0] ? list : null }, c.body);
        drafts.forEach((d, index) => { if (d.reply === root) comment({ kind: "draft", draft: d, index }, d.body); });
      }
    };
    // The lines the diff shows.
    const shownLines = new Set((file?.rows ?? []).filter((r) => !r.hidden && r.line != null).map((r) => `${r.side}:${r.line}`));
    const commentsOn = (row) => {
      if (row?.line == null) return;
      // GitHub's comments on this line, thread by thread, each thread followed by your unsent replies to it.
      threadsOf(threads.filter((c) => c.line === row.line && c.side === row.side), false);
      drafts.forEach((d, index) => { if (placed.has(d) && d.path === row.path && d.line === row.line && d.side === row.side) comment({ kind: "draft", draft: d, index }, d.body); });
      // What the research found on this line: whole until a draft is made of it or it is dismissed;
      // a nit starts folded.
      if (row.side !== "RIGHT") return;
      for (const f of findings.filter((x) => x.path === row.path && x.line === row.line)) {
        const how = done[f.id] ?? (f.severity === "nit" ? "nit" : null);
        if (how && !this.openFindings.has(f.id)) { folded({ kind: "finding-folded", finding: f, how }); continue; }
        const text = [`**${f.title}**`, ...f.points.map((p) => `- ${p}`), ...(f.sources.length ? [`> ${L("根拠", "Grounds")}: ${f.sources.join(" · ")}`] : [])].join("\n");
        comment({ kind: "finding", finding: f, how }, text);
      }
    };
    const findings = this.showResearch ? this.research?.findings ?? [] : [];
    const done = this.findingsDone();
    // Comments on the file as a whole come before its lines.
    threadsOf((this.detail?.threads ?? []).filter((c) => c.whole && c.path === file?.path), "whole");
    let widest = 0;
    // What can't stand side by side shows in one column whatever the setting.
    const split = this.split && this.twoFit(file);
    if (file && !split) {
      for (const row of file.rows) { if (row.hidden) continue; push(row); commentsOn(row); widest = Math.max(widest, textWidth(row.text)); }
    } else if (file) {
      // Each half wraps to its share of the pane: line number, mark and gaps take 64px of it, and a
      // little is kept spare, since the widths here are estimates of the font's.
      const halfText = Math.max(80, Math.floor(((this.paneW ?? 800) - 1) / 2) - HALF_X0 - 24);
      // A wrapped line keeps its colors: each piece takes the slice of the line's pieces it covers. Worked out
      // for the rows drawn or pointed at (`l` and `r` below); how many lines a row takes, for all of them.
      const pieces = (row) => {
        if (!row) return [[]];
        return wrapSegs(row.text, row.segs ?? [{ text: row.text, kind: null }], halfText);
      };
      const linesOf = (row) => (row ? wrapCode(row.text, halfText).length : 1);
      const pushPair = (left, right) => {
        const lines = Math.min(40, Math.max(linesOf(left), linesOf(right)));
        push({ kind: "pair", left, right, get l() { return pieces(left); }, get r() { return pieces(right); }, lines }, lines * ROW_H);
      };
      // Removed lines pair with the added lines that follow them; an unchanged line stands on both sides.
      let gone = [], come = [], ends = [];
      const flush = () => {
        for (let k = 0; k < Math.max(gone.length, come.length); k++) {
          const left = gone[k] ?? null, right = come[k] ?? null;
          pushPair(left, right);
          commentsOn(left);
          commentsOn(right);
        }
        for (const row of ends) push(row);
        gone = []; come = []; ends = [];
      };
      for (const row of file.rows) {
        if (row.hidden) continue;
        if (row.kind === "-") gone.push(row);
        else if (row.kind === "+") come.push(row);
        // "\\ No newline at end of file" stands between a removed line and the added one it pairs with.
        else if (row.kind === "" && row.text.startsWith("\\")) ends.push(row);
        else {
          flush();
          if (row.kind === " ") { pushPair(row, row); commentsOn(row); }
          else push(row);
        }
      }
      flush();
    }
    // Comments on unchanged lines the diff leaves out (GitHub takes them on lines it shows when asked), after
    // the file's lines. (A part of the changes has only the comments on its lines: the others are the whole's.)
    const away = this.part ? [] : threads.filter((c) => !shownLines.has(`${c.side}:${c.line}`)).sort((a, b) => a.line - b.line);
    if (away.length) {
      push({ kind: "outdated-head", count: new Set(away.map((c) => c.reply ?? c.id)).size, away: true }, ROW_H + 16);
      threadsOf(away, "away");
    }
    // The comments on lines this diff no longer has, after the file's lines, in the order of those lines.
    const old = (this.part ? [] : this.detail?.threads ?? []).filter((c) => c.outdated && c.path === file?.path).sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
    if (old.length) {
      push({ kind: "outdated-head", count: new Set(old.map((c) => c.reply ?? c.id)).size }, ROW_H + 16);
      threadsOf(old, true);
    }
    // More than the list takes: the last of the file's lines go. The comments on them stay, after the line that says so.
    if (rows.length > MAX_ROWS) {
      let at = rows.length;
      for (let over = rows.length - MAX_ROWS + 1; over > 0;) {
        const { kind } = rows[--at];
        if (kind.length < 2 || kind === "pair") { rows.splice(at, 1); sizes.splice(at, 1); over--; }
      }
      rows.splice(at, 0, { kind: "", text: L("…（続きは GitHub で見てください）", "… (the rest is on GitHub)"), path: file.path });
      sizes.splice(at, 0, ROW_H);
    }
    this.rows = rows;
    this.sizes = sizes;
    // Where each row starts down the list, and (last) where the list ends: for finding the row under the pointer.
    this.tops = [0];
    for (const size of sizes) this.tops.push(this.tops[this.tops.length - 1] + size);
    // Side by side, the two halves share the pane (a long line is cut at its half's edge);
    // in one column the pane scrolls sideways to the longest line.
    this.width = split ? 300 : Math.max(300, widest + HIT_W + ONE_X0 + 16);
  }

  commentWidth() {
    // At its narrowest it still holds the three chips of a finding.
    return Math.max(180, Math.min(900, (this.paneW ?? 800) - 58 - 24));
  }

  // A draft still has its place: the line it is on is in the diff, or (a reply) the comment it answers is still there.
  anchored(d) {
    if (d.reply) return (this.detail?.threads ?? []).some((c) => (c.reply ?? c.id) === d.reply);
    const has = (line, text) => this.whole.some((f) => f.path === d.path && f.rows.some((r) => r.line === line && r.side === d.side && (text == null || r.text === text)));
    return has(d.line, d.text) && (d.startLine == null || has(d.startLine));
  }

  // Drafts on lines that moved since they were written (a push changed what is above them) go to where
  // their line's text is now, when the file has it once. The others don't fit a line any more (anchored).
  placeDrafts() {
    for (const d of this.draftsOf()) {
      if (d.reply || d.text == null || this.anchored(d)) continue;
      const rows = (this.whole.find((f) => f.path === d.path)?.rows ?? []).filter((r) => r.side === d.side && r.text === d.text);
      if (rows.length !== 1) continue;
      if (d.startLine != null) d.startLine += rows[0].line - d.line;
      d.line = rows[0].line;
      save("drafts", this.drafts);
    }
  }

  // The + of a line: a comment on that line, or -- with Shift, while a new comment is open on the same
  // side of the file -- the comment widened to run from where it started to this line.
  plusPressed(row) {
    const c = this.compose;
    if (this.pressShift && c && c.index == null && !c.reply && c.path === row.path && c.side === row.side && c.line !== row.line) {
      const anchor = c.anchor ?? c.line;
      if (this.hunkOf(row) !== this.hunkOf({ line: anchor, side: c.side })) { this.composeNote = L("複数行のコメントは、同じ差分のまとまり（@@ で区切られた範囲）の中でしか付けられません。", "A comment on several lines must stay within one hunk (the range an @@ line starts)."); return; }
      this.compose = { ...c, anchor, startLine: Math.min(anchor, row.line), line: Math.max(anchor, row.line) };
      this.composeNote = null;
      return;
    }
    this.startDraft(row);
  }

  // Brings a row of the diff into view.
  scrollDiff(i) {
    goesTo(this, shownOn(this.rows[i], this.halves.view));
    this.diffScroll.scroll_to_item(i, i === 0 ? "top" : "center");
  }

  // Goes to row `i` of the diff and keeps it as `place` ("diffAt" or "markAt"). Of a side-by-side row it is on the half
  // being read, or on the other when that one's line does not fit.
  land(place, i, fits = Boolean) {
    const r = this.rows[i];
    let half = this.halves.view;
    if (r?.kind === "pair" && !fits(half === "l" ? r.left : r.right)) half = half === "l" ? "r" : "l";
    this[place] = i;
    this.halves[place] = this.halves.view = half;
    this.scrollDiff(i);
  }

  // The row of the diff `py` down its pane, and how far down that row: the list's rows take no
  // handlers of their own, so the pane works out which one the pointer is on. Null below the last.
  rowAt(py) {
    const tops = this.tops ?? [0], y = this.diffScroll.offset().y + py;
    if (!(y >= 0) || y >= tops[tops.length - 1]) return null;
    let lo = 0, hi = tops.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (tops[mid] <= y) lo = mid; else hi = mid - 1;
    }
    return { i: lo, y: y - tops[lo] };
  }

  // A press on a chip of row `i`'s card: Copy on a draft or a finding copies it; those of a thread's comment
  // are threadChips'. True when it did.
  chipPressed(i, cx) {
    const row = this.rows[i];
    if (!this.hasChips(row)) return false;
    // The chip ends at the card's right edge, inside its padding (8) and border (1); the card starts
    // 58 in and is commentWidth() wide, a reply's indent taken off its width. It sits on the heading,
    // under the row's padding (4), the border and the card's padding (4); on a narrow card, on the line under that (`under`).
    // A folded thread's is on its first line.
    const right = 58 + this.commentWidth() - 9, x = this.pressX, y = this.pressY, fold = row.kind === "resolved", top = fold ? 4 : 9 + (row.under ? CARD_HEAD : 0);
    if (x == null || y == null || y < top || y > top + (fold ? ROW_H : CARD_HEAD)) return false;
    // The k-th chip from the right (0 the rightmost), or -1.
    const k = [0, 1, 2].find((n) => x >= right - (n + 1) * CHIP_W - n * CHIP_GAP && x <= right - n * (CHIP_W + CHIP_GAP)) ?? -1;
    if (row.kind === "thread" || fold) {
      const chip = this.threadChips(row)[k];
      if (chip === "delete") this.deletePressed(row.comment, cx);
      else if (chip === "edit") this.startEdit(row.comment);
      else if (chip === "resolve") this.toggleThread(row.list, cx);
      else return false;
      return true;
    }
    if (row.kind !== "finding") { if (k !== 0) return false; this.copyDrafts([row.draft], cx); return true; }
    const open = row.how == null || row.how === "nit";
    const chip = ["copy", ...(open ? ["dismiss"] : []), "draft"][k];
    if (chip === "copy") this.copyFindings([row.finding], cx);
    else if (chip === "dismiss") { this.dismissFinding(row.finding.id); this.rebuild(); }
    else if (chip === "draft") this.startFinding(row.finding);
    else return false;
    return true;
  }

  // A card with chips on it: a draft, a finding, or a thread's (threadChips).
  hasChips(row) {
    return row?.kind === "draft" || row?.kind === "finding" || this.threadChips(row).length > 0;
  }

  // The chips of a thread's row, from the right: Delete and Edit on a comment of yours, and Resolve on the
  // thread's first comment, or on its fold once it is resolved (`list`, its comments).
  threadChips(row) {
    return [...(this.deletable(row) ? ["delete", "edit"] : []), ...(row?.list?.[0].thread && (row.kind === "resolved" || !row.comment.resolved) ? ["resolve"] : [])];
  }

  // The word on the button that does it.
  resolveWord(list) { return list[0].resolved ? L("未解決に", "Reopen") : L("解決", "Resolve"); }

  // Resolves a thread (`list`, its comments) on GitHub, or takes that back. It shows at once and is undone
  // if GitHub refuses it; until GitHub answers, another press on the thread does nothing.
  toggleThread(list, cx) {
    const pr = this.picked, { thread, resolved } = list[0];
    if (!pr || this.resolving.has(thread)) return;
    const show = (on) => { for (const c of list) c.resolved = on; this.rebuild(); };
    this.resolving.add(thread);
    this.openResolved.delete(list[0].reply ?? list[0].id);
    show(!resolved);
    cx.spawn(async (cx) => {
      try { await setResolved(pr, thread, !resolved); }
      catch (e) {
        show(resolved);
        notify({ title: resolved ? L("スレッドを未解決に戻せませんでした", "Could not unresolve the thread") : L("スレッドを解決できませんでした", "Could not resolve the thread"), body: String(e?.message ?? e).slice(0, 200), level: "warning" });
      }
      this.resolving.delete(thread);
      cx.notify();
    });
  }

  // A comment GitHub has that you wrote, which you can delete.
  deletable(row) {
    return row?.kind === "thread" && row.comment.user === this.logins[hostOf(this.picked.url)];
  }

  // Deletes a comment of yours from GitHub. The first press arms it, the second deletes: it can't be
  // undone. The comments are read again to show it gone.
  deletePressed(c, cx) {
    const pr = this.picked;
    if (!pr || this.deleting) return;
    if (this.deleteArmed !== c.id) { this.deleteArmed = c.id; this.rebuild(); return; }
    this.deleteArmed = null;
    this.deleting = c.id;
    this.rebuild();
    cx.spawn(async (cx) => {
      try {
        await deleteComment(pr, c.id);
        notify({ title: L("コメントを削除しました", "Comment deleted"), body: `${pr.repoName} #${pr.number} · ${c.path}:${c.line}`, level: "success" });
        await this.readAgain(pr, cx);
      } catch (e) {
        notify({ title: L("コメントを削除できませんでした", "Could not delete the comment"), body: String(e?.message ?? e).slice(0, 200), level: "warning" });
      }
      this.deleting = null;
      this.rebuild();
      cx.notify();
    });
  }

  // The line of a row a + belongs to: the row itself, or one side of a side-by-side row.
  sideOf(i, side) {
    const r = this.rows[i];
    if (!r) return null;
    if (r.kind === "pair") return side === "l" ? r.left : r.right;
    return ["+", "-", " "].includes(r.kind) ? r : null;
  }

  // A drag from a + ended on another line: a comment on every line from where it started to there.
  endDrag() {
    const d = this.drag;
    this.drag = null;
    if (!d || d.to === d.from) return false;
    const a = this.sideOf(d.from, d.side), b = this.sideOf(d.to, d.side);
    if (a?.line == null) return false;
    this.startDraft(a);
    if (b?.line != null && b.side === a.side && b.line !== a.line) {
      if (this.hunkOf(b) !== this.hunkOf(a)) this.composeNote = L("複数行のコメントは、同じ差分のまとまり（@@ で区切られた範囲）の中でしか付けられません。", "A comment on several lines must stay within one hunk (the range an @@ line starts).");
      else this.compose = { ...this.compose, anchor: a.line, startLine: Math.min(a.line, b.line), line: Math.max(a.line, b.line) };
    }
    return true;
  }

  // Which hunk of the shown file's whole diff a line is in (GitHub takes a multi-line comment within one hunk only).
  hunkOf({ line, side }) {
    let hunk = -1;
    for (const r of this.whole.find((f) => f.path === this.file)?.rows ?? []) {
      if (r.kind === "@") hunk++;
      else if (r.line === line && r.side === side) return hunk;
    }
    return null;
  }

  // Whether a line of the diff is inside the range of the comment being written.
  // ---- searching the file shown --------------------------------------------
  // Cmd+F (or Ctrl+F) opens a bar over the code or the diff. What is typed is looked for in the file shown, in
  // any case; every match is marked, the first one from the current line on is brought into view,
  // and Enter / Shift+Enter go to the next / previous line with one. Escape closes the bar.

  // What the bar looks for (lower case), or "" when it is closed or empty.
  findQuery() {
    return this.findOpen ? (this.findInput?.value() ?? "").toLowerCase() : "";
  }

  // The text of each row of what is shown: the code's lines, or the diff's (both halves of a side-by-side row).
  findLines() {
    if (this.view === "code") return (this.code?.rows ?? []).map((r) => r.text);
    return this.rows.map((r) => (r.kind === "pair" ? `${r.left?.text ?? ""}\n${r.right?.text ?? ""}` : ["+", "-", " "].includes(r.kind) ? r.text : ""));
  }

  openFind() {
    this.findOpen = true;
    this.findInput.focus();
    const value = this.findInput.value();
    if (value) this.findInput.set_selected_range({ start: 0, end: value.length });
  }

  closeFind() {
    this.findOpen = false;
    this.findHits = [];
    this.findAt = -1;
    // Opened again with the same words, Enter looks for them anew.
    this.findKey = null;
    this.selFocus.focus();
  }

  // Looks again (the text changed, or the file or view did); goes to the first match from the current line on.
  runFind(cx) {
    const q = this.findQuery();
    this.findKey = this.selKey();
    this.findHits = [];
    this.findAt = -1;
    if (!q) return;
    this.findLines().forEach((text, i) => { if (text.toLowerCase().includes(q)) this.findHits.push(i); });
    if (!this.findHits.length) return;
    const here = this.view === "code" ? this.codeAt : this.diffHere();
    const from = this.findHits.findIndex((i) => i >= here);
    this.goFind(from >= 0 ? from : 0, cx);
  }

  stepFind(by, cx) {
    if (this.findKey !== this.selKey()) { this.runFind(cx); return; }
    const n = this.findHits.length;
    if (!n) return;
    this.goFind(((this.findAt < 0 ? (by > 0 ? -1 : 0) : this.findAt) + by + n) % n, cx);
  }

  goFind(k, cx) {
    this.findAt = k;
    const row = this.findHits[k];
    if (this.view === "code") { this.codeAt = row; this.scrollCode(row, "center"); this.ensureBlame(cx); }
    else { const q = this.findQuery(); this.land("diffAt", row, (r) => r?.text.toLowerCase().includes(q)); }
  }

  // In the code view `col` is the column the bar is over: its buttons and Esc act on that column
  // (a press on them doesn't make the column the one in use).
  findBar(t, col = null) {
    const inCol = (fn) => (col ? this.inCol(col, fn) : fn());
    const stale = this.findKey !== this.selKey();
    const n = this.findHits.length, q = this.findQuery();
    const count = !q ? "" : stale ? L("Enter で検索", "Enter to search") : n ? L(`${this.findAt + 1} / ${n} 行`, `${this.findAt + 1} of ${n} lines`) : L("見つかりません", "No results");
    const button = (id, icon, tip, onClick) => div().id(id).w(22).h(22).flex_none().flex().items_center().justify_center().rounded(R.sm).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => { inCol(() => onClick(cx)); cx.notify(); }).child(ico(icon, 12, t.muted));
    const box = h_flex().id("find-box").w(320).min_w(0).h(26).px(8).items_center().rounded(R.sm).border(1).border_color(t.input).bg(t.background)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(Input.new(this.findInput).flex_1().h_full().text_size(12).text_color(t.foreground));
    const found = div().text_color(q && !n && !stale ? t.blocked : t.muted).child(count);
    const prev = button("find-prev", "chevron-up", L("前の一致（Shift+Enter）", "Previous match (Shift+Enter)"), (cx) => this.stepFind(-1, cx));
    const next = button("find-next", "chevron-down", L("次の一致（Enter）", "Next match (Enter)"), (cx) => this.stepFind(1, cx));
    const close = button("find-close", "x", L("閉じる（Esc）", "Close (Esc)"), () => this.closeFind());
    // Where there is no room for all of it in a row, what is typed gets one with the button that closes the bar.
    const narrow = ((col ? col.colW : this.barW) ?? 800) < BAR_MIN;
    return (narrow ? v_flex().px(4).py(4).gap(2).child(h_flex().gap(4).items_center().child(box).child(close))
      .child(h_flex().min_h(22).gap(2).items_center().child(found.flex_1().min_w(0).px(4)).child(prev).child(next))
      : h_flex().h(34).px(8).gap(6).items_center().child(box).child(found.flex_none().min_w(80)).child(prev).child(next).child(div().flex_1()).child(close))
      .id("find-bar").flex_none().border_b(1).border_color(t.border).bg(t.chrome).text_size(12)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); inCol(() => this.closeFind()); cx.notify(); } });
  }

  // ---- selecting text ------------------------------------------------------
  // A drag over the text of the lines (not from a +) selects text on one side: the code, the one
  // column of the diff, or one half of the side-by-side diff. A press without a drag is still a click
  // (it marks the name under it). Cmd+C, or the bar's copy button, copies what is selected.

  // What the selection belongs to: the view, its file and how the diff is laid out. A selection
  // made in another of these is not shown or copied.
  selKey() {
    if (this.view === "code") return `code|${this.code?.path ?? ""}`;
    const f = this.current();
    return `diff|${f?.path ?? ""}|${Boolean(f && this.split && this.twoFit(f))}`;
  }

  // The text of row `i` on a side ("code", "one", "l" or "r"), or null when that row has no line there.
  selLineText(side, i) {
    if (side === "code") return this.code?.rows[i]?.text ?? null;
    const row = this.rows[i];
    if (!row) return null;
    if (side === "one") return ["+", "-", " "].includes(row.kind) ? row.text : null;
    if (row.kind !== "pair") return null;
    return (side === "l" ? row.left : row.right)?.text ?? null;
  }

  // Where a pointer at `x` across row `i` (and `y` down it, for a wrapped half) falls between the
  // characters of that side's line: a character index from 0.
  selColAt(side, i, x, y) {
    const colIn = (text, px) => {
      const chars = [...text];
      let at = 0, used = 0;
      while (at < chars.length) {
        const w = chars[at].charCodeAt(0) < 0x2e80 ? HIT_W : HIT_WIDE;
        if (used + w / 2 > px) break;
        used += w; at++;
      }
      return at;
    };
    if (side === "code") return colIn(this.selLineText(side, i) ?? "", x - CODE_X0);
    if (side === "one") return colIn(this.selLineText(side, i) ?? "", x - ONE_X0);
    const row = this.rows[i];
    const pieces = (side === "l" ? row?.l : row?.r) ?? [];
    const k = Math.max(0, Math.min(pieces.length - 1, Math.floor((y ?? 0) / ROW_H)));
    let before = 0;
    for (let j = 0; j < k; j++) before += pieces[j].reduce((n, sg) => n + [...sg.text].length, 0);
    const text = (pieces[k] ?? []).map((sg) => sg.text).join("");
    return before + colIn(text, x - HALF_X0);
  }

  // The selection's ends in reading order, or null when there is none to show here.
  selRange() {
    const s = this.sel;
    if (!s || s.key !== this.selKey()) return null;
    const [a, b] = s.a.row < s.b.row || (s.a.row === s.b.row && s.a.col <= s.b.col) ? [s.a, s.b] : [s.b, s.a];
    return a.row === b.row && a.col === b.col ? null : { side: s.side, a, b };
  }

  // The part of row `i`'s line on `side` that is selected, as characters `[from, to)` of the piece
  // starting at character `start` and `len` long; null when none of it is.
  selIn(side, i, start = 0, len = Infinity) {
    const r = this.selRange();
    if (!r || r.side !== side || i < r.a.row || i > r.b.row || this.selLineText(side, i) == null) return null;
    const from = Math.max(start, i === r.a.row ? r.a.col : 0), to = Math.min(start + len, i === r.b.row ? r.b.col : Infinity);
    return to > from ? [from - start, to - start] : null;
  }

  // The selected text, its lines joined by newlines (rows without a line on that side are left out).
  selText() {
    const r = this.selRange();
    if (!r) return "";
    const lines = [];
    for (let i = r.a.row; i <= r.b.row; i++) {
      const text = this.selLineText(r.side, i);
      if (text == null) continue;
      const chars = [...text];
      lines.push(chars.slice(i === r.a.row ? r.a.col : 0, i === r.b.row ? r.b.col : chars.length).join(""));
    }
    return lines.join("\n");
  }

  // The lines the selection touches, whole, to ask about: `{ at, note, code }`, where they are and what they say.
  selLines() {
    const r = this.selRange();
    if (!r) return null;
    // One that ends before a line's first character doesn't touch that line.
    const last = r.b.col === 0 ? r.b.row - 1 : r.b.row, rows = [];
    for (let i = r.a.row; i <= last; i++) {
      if (this.selLineText(r.side, i) == null) continue;
      const row = this.rows[i];
      rows.push(r.side === "code" ? { kind: " ", number: i + 1, text: this.code.rows[i].text } : r.side === "one" ? row : r.side === "l" ? { ...row.left, number: row.left.kind === "-" ? row.left.number : row.left.old } : row.right);
    }
    if (!rows.length) return null;
    // Removed lines among others are told by their marks; the numbers are then those of the others.
    const code = this.view === "code", now = rows.filter((x) => x.kind !== "-"), before = r.side === "l" || !now.length, of = before ? rows : now;
    const path = code ? this.code.path : before && this.current().from ? this.current().from : this.current().path, marked = r.side === "one" && rows.some((x) => x.kind !== " ");
    const from = of[0].number, to = of.at(-1).number, text = rows.map((x) => (marked ? x.kind : "") + x.text).join("\n");
    const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    return { at: `${path}:${from}${to === from ? "" : `-${to}`}`, note: [before ? L("変更前", "before the change") : null, this.part?.commit && !code ? L(`コミット ${this.part.commit.oid.slice(0, 7)} の時点`, `at commit ${this.part.commit.oid.slice(0, 7)}`) : null].filter(Boolean).join(L("、", ", ")),
      code: `${fence}${marked ? "diff" : /\.(\w+)$/.exec(path)?.[1] ?? ""}\n${text}\n${fence}` };
  }

  // "Ask" on the selection: its lines go with the next question, whose box opens. Another selection's join them.
  askSel() {
    const lines = this.selLines();
    if (!lines) { notify({ title: L("聞く行が選ばれていません", "No lines selected to ask about"), body: L("差分かコードの文字をドラッグして選んでください。", "Drag over text in the diff or the code to select it."), level: "info" }); return; }
    if (!this.askLines.some((x) => x.at === lines.at && x.code === lines.code)) this.askLines.push(lines);
    if (!this.askOpen) this.pressAsk();
    this.askInput.focus();
  }

  // What Cmd+C copies: the text selected in the preview while it is shown, else in the diff or the code.
  copyText() {
    return (this.view === "preview" && this.preview?.copy) || this.selText();
  }

  copySel(cx) {
    const text = this.copyText();
    if (!text) { notify({ title: L("コピーする文字が選ばれていません", "Nothing selected to copy"), body: L("差分かコードの文字をドラッグして選んでください。", "Drag over text in the diff or the code to select it."), level: "info" }); return; }
    cx.write_to_clipboard(text);
    notify({ title: L("コピーしました", "Copied"), body: L(`${text.split("\n").length} 行・${[...text].length} 文字`, `${text.split("\n").length} lines · ${[...text].length} characters`), level: "info", timeout: 2000 });
  }

  // A press on the text of row `i` starts a selection there; `side` is where it was pressed.
  startSel(side, i, x, y) {
    if (this.selLineText(side, i) == null) { this.sel = null; return; }
    const at = { row: i, col: this.selColAt(side, i, x, y) };
    this.sel = { key: this.selKey(), side, a: at, b: { ...at }, active: true };
    this.selFocus.focus();
  }

  // The pointer over row `i` while the button is held moves the selection's end there. True when it moved.
  moveSel(i, x, y) {
    const s = this.sel;
    if (!s?.active || this.selLineText(s.side, i) == null) return false;
    const col = this.selColAt(s.side, i, x, y);
    if (s.b.row === i && s.b.col === col) return false;
    s.b = { row: i, col };
    return true;
  }

  // Letting go: a press that selected nothing is a click, and the selection is dropped.
  endSel() {
    const s = this.sel;
    if (!s?.active) return;
    s.active = false;
    if (this.selRange()) this.selDone = true;
    else this.sel = null;
  }

  inRange(r) {
    if (!r || r.line == null) return false;
    const d = this.drag;
    if (d && d.to !== d.from) {
      const a = this.sideOf(d.from, d.side), b = this.sideOf(d.to, d.side);
      if (a && b && a.side === b.side) return r.path === a.path && r.side === a.side && r.line >= Math.min(a.line, b.line) && r.line <= Math.max(a.line, b.line);
    }
    const c = this.compose;
    return Boolean(c && c.startLine != null && r.path === c.path && r.side === c.side && r.line >= c.startLine && r.line <= c.line);
  }

  startDraft(row, index = null) {
    const c = this.compose;
    // The line the box is already open on keeps what is being written there.
    if (index == null && c && c.index == null && !c.reply && !c.finding && c.path === row.path && c.line === row.line && c.side === row.side) { this.editor.focus(); return; }
    this.keepUnsent();
    const d = index == null ? null : this.draftsOf()[index];
    this.composeNote = null;
    this.compose = { path: row.path, line: row.line, side: row.side, index, reply: d?.reply ?? null, to: d?.to ?? null, startLine: d?.startLine ?? null, initial: d?.body ?? "" };
    this.editor.set_value(d?.body ?? "");
    this.editor.focus();
  }

  // Opens a comment of yours for rewriting; saving puts the new text on GitHub in its place.
  startEdit(c) {
    if (this.compose?.edit === c.id) { this.editor.focus(); return; }
    this.keepUnsent();
    this.deleteArmed = null;
    this.compose = { path: c.path, line: c.line, side: c.side, index: null, edit: c.id, initial: c.body };
    this.editor.set_value(c.body);
    this.editor.focus();
  }

  // Saves the comment being rewritten on GitHub, then reads the comments again to show it.
  sendEdit(cx) {
    const c = this.compose, body = this.editor.value().trim(), pr = this.picked;
    if (!c?.edit || !body || !pr || this.editing) return;
    this.editing = true;
    this.composeNote = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await editComment(pr, c.edit, body);
        if (this.compose === c) { this.compose = null; this.editor.set_value(""); }
        notify({ title: L("コメントを書き換えました", "Comment edited"), body: `${pr.repoName} #${pr.number} · ${c.path}:${c.line}`, level: "success" });
        await this.readAgain(pr, cx);
      } catch (e) {
        const why = String(e?.message ?? e);
        if (this.compose === c) this.composeNote = `${L("書き換えられませんでした", "The comment was not changed")}: ${why}`;
        else notify({ title: L("コメントを書き換えられませんでした", "The comment was not changed"), body: `${pr.repoName} #${pr.number} · ${c.path}:${c.line}\n${why.slice(0, 200)}`, level: "warning" });
      }
      this.editing = false;
      this.rebuild();
      cx.notify();
    });
  }

  // Answers a comment GitHub already has: the reply joins the thread that comment is in.
  startReply(row) {
    if (this.compose?.reply === row.root && this.compose.index == null) { this.editor.focus(); return; }
    this.keepUnsent();
    const c = row.comment;
    this.compose = { path: c.path, line: c.line, side: c.side, index: null, reply: row.root, to: c.user, initial: "" };
    this.editor.set_value("");
    this.editor.focus();
  }

  // Leaves the comment box: what is written there and not saved becomes a draft on its line (or the
  // draft or reply it was), so moving to another line, file or pull request loses nothing. Text left
  // as the box opened with it (a draft's own body, a finding's wording) isn't saved again.
  keepUnsent() {
    const c = this.compose, body = this.editor.value().trim();
    // A comment of yours being rewritten isn't a draft: leaving it drops the rewrite. Nor is a reply on
    // its way (sendReply), which becomes one only if it can't be sent.
    if (c && !c.edit && !c.sending && this.picked && body && body !== (c.initial ?? "").trim()) this.storeDraft();
    this.compose = null;
  }

  // Sends the reply being written on its own, at once: a comment in its thread, not part of a review.
  // The first press arms it, the second sends: it reaches other people and cannot be taken back.
  // A reply draft sent this way is gone from the drafts; the thread is read again to show it.
  sendReply(cx) {
    const c = this.compose, body = this.editor.value().trim(), pr = this.picked;
    if (!c?.reply || !body || !pr || this.replying) return;
    if (this.replyArmed !== c) { this.replyArmed = c; cx.notify(); return; }
    const draft = c.index != null ? this.draftsOf()[c.index] : null;
    this.replyArmed = null;
    this.replying = true;
    c.sending = true;
    this.composeNote = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await postReply(pr, c.reply, body);
        if (this.compose === c) { this.compose = null; this.editor.set_value(""); }
        if (draft) this.removeDrafts(pr.url, [draft]);
        notify({ title: L("返信を送りました", "Reply sent"), body: `${pr.repoName} #${pr.number} · ${c.to ?? ""}`, level: "success" });
        await this.readAgain(pr, cx);
      } catch (e) {
        c.sending = false;
        // Its box was left meanwhile: what it said is kept as a draft (the draft it was, or a new one).
        if (this.compose !== c) {
          const list = (this.drafts[pr.url] ??= []), at = list.indexOf(draft);
          if (at >= 0) list[at] = { ...draft, body }; else list.push({ path: c.path, line: c.line, side: c.side, body, reply: c.reply, to: c.to });
          save("drafts", this.drafts);
          notify({ title: L("返信を送れませんでした（下書きに残しました）", "The reply was not sent (kept as a draft)"), body: `${pr.repoName} #${pr.number}\n${String(e?.message ?? e).slice(0, 200)}`, level: "warning" });
        }
        // A write that errors may still have arrived: GitHub is the place to look before retrying.
        else this.composeNote = `${L("返信を送れませんでした", "The reply was not sent")}: ${String(e?.message ?? e)}${L("（届いたかどうかは GitHub で確かめてから、送り直してください）", " (check on GitHub whether it arrived before sending again)")}`;
      }
      this.replying = false;
      this.rebuild();
      cx.notify();
    });
  }

  saveDraft(cx) {
    if (this.compose?.edit) { this.sendEdit(cx); return; }
    if (this.compose?.sending || !this.storeDraft()) return;
    cx.notify();
  }

  // What the box holds, saved as a draft (a new one, or the draft it opened); false when it holds nothing.
  storeDraft() {
    const body = this.editor.value().trim();
    if (!this.compose || !body) return false;
    const list = (this.drafts[this.picked.url] ??= []);
    const { path, line, side, index, reply, to, startLine } = this.compose;
    const range = startLine != null && startLine < line ? { startLine } : {};
    const finding = this.compose.finding ? { finding: this.compose.finding } : {};
    // What the line says: the draft stays with it when a push moves it (placeDrafts).
    const text = this.whole.find((f) => f.path === path)?.rows.find((r) => r.line === line && r.side === side)?.text;
    if (index == null) list.push({ path, line, side, body, ...(text != null ? { text } : {}), ...range, ...(reply ? { reply, to } : {}), ...finding }); else list[index] = { ...list[index], body, handed: undefined };
    save("drafts", this.drafts);
    if (this.compose.finding) this.openFindings.delete(this.compose.finding);
    this.compose = null;
    this.rebuild();
    return true;
  }

  // ---- research (research.js) ----------------------------------------------

  // Asks the agent picked about the pull request shown (again, when it was asked before). It reads for
  // a minute or more; the answer is kept, so switching to another pull request meanwhile loses nothing.
  startResearch(cx) {
    const pr = this.picked;
    if (!pr || this.researching.has(pr.url)) return;
    if (!this.detail || this.diffText == null) { this.researchError = L("PR の本文と差分を読み込んでから押してください。", "Wait until the description and the diff have loaded."); return; }
    this.researching.add(pr.url);
    this.researchError = null;
    const job = { body: shownText(this.detail.body ?? "", 20000), diff: this.diffText, files: this.whole, mine: Boolean(pr.mine), agent: this.agent, ...this.researchSet() };
    cx.spawn(async (cx) => {
      try {
        const r = await runResearch(pr, job);
        if (this.picked?.url === pr.url) { this.research = r; this.showResearch = true; save("show-research", true); this.rebuild(); }
        notify({ title: L("下調べが終わりました", "Research done"), body: L(`${nameOf(pr)}: ${r.findings.length} 件`, `${nameOf(pr)}: ${r.findings.length} finding${r.findings.length === 1 ? "" : "s"}`), level: "info" });
      } catch (e) {
        const why = String(e?.message ?? e);
        if (this.picked?.url === pr.url) this.researchError = why;
        notify({ title: L("下調べできませんでした", "Research failed"), body: why.slice(0, 200), level: "warning" });
      }
      this.researching.delete(pr.url);
      cx.notify();
    });
  }

  // What was done with the findings of the research shown: { id: "drafted" | "dismissed" }. A finding
  // is drafted while a draft made from it is there (deleting the draft brings the finding back).
  findingsDone() {
    if (!this.research) return {};
    const done = { ...(this.researchDone[`${this.picked.url}@${this.research.sha}`] ?? {}) };
    for (const d of this.draftsOf()) if (d.finding) done[d.finding] = "drafted";
    return done;
  }

  // Copies findings as text, each headed by its file and line, to paste elsewhere (Slack, a chat
  // with an agent): what it is, its title, its points and its grounds. Several are preceded by the
  // pull request, and go most severe first; a finding drafted or dismissed says so.
  copyFindings(list, cx) {
    if (!list.length) return;
    list = [...list].sort((a, b) => severityRank(a) - severityRank(b));
    const done = this.findingsDone();
    const one = (f) => [
      `${f.path}:${f.line} [${findingLabel(f, this.research?.mine)}]${done[f.id] ? ` (${done[f.id] === "drafted" ? L("下書きにした", "drafted") : L("対応不要にした", "dismissed")})` : ""} ${f.title}`,
      ...f.points.map((p) => `- ${p}`),
      ...(f.sources.length ? [`${L("根拠", "Grounds")}: ${f.sources.join(" · ")}`] : []),
    ].join("\n");
    const pr = this.picked;
    const text = list.length === 1 ? one(list[0]) : [this.copyHead(pr), ...list.map(one)].join("\n\n");
    cx.write_to_clipboard(text);
    notify({ title: L("コピーしました", "Copied"), body: L(`下調べ ${list.length} 件`, `${list.length} finding${list.length === 1 ? "" : "s"}`), level: "info", timeout: 2000 });
  }

  // Where a draft is, in words: its file and lines.
  draftHead(d) {
    return `${d.path}${d.line == null ? "" : `:${d.startLine != null ? `${d.startLine}–` : ""}${d.line}`}${d.side === "LEFT" ? L("（削除側）", " (removed side)") : ""}${d.reply ? L(`（${d.to ?? ""} への返信）`, ` (reply to ${d.to ?? ""})`) : ""}`;
  }

  // What copied findings and drafts are of.
  copyHead(pr) { return pr.local ? `${nameOf(pr)}\n${pr.dir}` : `${pr.repo}#${pr.number} ${pr.title}\n${pr.url}`; }

  // Copies your drafts as text, each headed by its file and lines, to paste elsewhere (Slack, a chat
  // with an agent). Several are preceded by the pull request, and go in file and line order.
  copyDrafts(list, cx) {
    if (!list.length) return;
    const one = (d) => `${this.draftHead(d)}\n${d.body}`;
    const pr = this.picked;
    const sorted = [...list].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
    const text = list.length === 1 ? one(list[0]) : [this.copyHead(pr), ...sorted.map(one)].join("\n\n");
    cx.write_to_clipboard(text);
    notify({ title: L("コピーしました", "Copied"), body: L(`下書き ${list.length} 件`, `${list.length} draft${list.length === 1 ? "" : "s"}`), level: "info", timeout: 2000 });
  }

  // A finding put aside: it folds, and stays folded for this head commit.
  dismissFinding(id) {
    const key = `${this.picked.url}@${this.research.sha}`;
    this.researchDone[key] = { ...(this.researchDone[key] ?? {}), [id]: "dismissed" };
    save("research-done", this.researchDone);
    this.openFindings.delete(id);
  }

  // A finding pressed: the comment box opens on its line with the agent's draft, to rewrite or drop.
  startFinding(f) {
    if (this.compose?.finding === f.id) { this.editor.focus(); return; }
    this.keepUnsent();
    this.composeNote = null;
    // A nit to someone else starts with the nits badge, as the label chips below would put it.
    const nits = f.severity === "nit" && !this.research?.mine && !LABEL.test(f.comment);
    const text = nits ? `${TAGS.find((x) => x.id === "nits").badge} ${f.comment}` : f.comment;
    this.compose = { path: f.path, line: f.line, side: "RIGHT", index: null, reply: null, to: null, startLine: null, finding: f.id, initial: text };
    this.editor.set_value(text);
    this.editor.focus();
  }

  dropDraft(index) {
    if (this.compose?.index === index) this.compose = null;
    this.removeDrafts(this.picked.url, [this.draftsOf()[index]]);
    this.rebuild();
  }

  // Takes `gone` out of a pull request's drafts. A box open on another draft stays on it; one open on a
  // draft taken out goes on as a new comment.
  removeDrafts(url, gone) {
    const list = this.drafts[url] ?? [], left = list.filter((d) => !gone.includes(d));
    const c = this.picked?.url === url ? this.compose : null;
    if (c?.index != null) { const at = left.indexOf(list[c.index]); c.index = at < 0 ? null : at; }
    if (left.length) this.drafts[url] = left; else delete this.drafts[url];
    save("drafts", this.drafts);
  }

  // Drafts of a branch here that went to an agent (handoff.js): they stay on their lines, marked so, and what changes from
  // here on is what changed "since".
  handedOver(pr, drafts, summary) {
    const at = new Date().toISOString();
    for (const d of drafts) d.handed = at;
    save("drafts", this.drafts);
    this.handed[pr.url] = { state: "COMMENTED", at, sha: pr.sha };
    save("handed", this.handed);
    if (this.summaries[pr.url] === summary) delete this.summaries[pr.url];
    if (this.picked?.url !== pr.url) return;
    this.picked.myReview = this.handed[pr.url];
    if (this.reviewBody.value() === summary) this.reviewBody.set_value("");
    this.side = null;
    this.rebuild();
  }

  // Sends everything written on this pull request as one review. The first press arms it;
  // the second one sends: what goes out reaches other people and cannot be taken back.
  send(event, cx) {
    if (this.sending) return;
    // The comment still open goes with the rest, as a draft (a comment of yours being rewritten stays open).
    if (!this.compose?.edit) this.keepUnsent();
    if (this.confirm !== event) { this.confirm = event; cx.notify(); return; }
    const pr = this.picked;
    const drafts = [...this.draftsOf()];
    // Until the diff and the comments are read, no draft can be told to fit its line.
    if (drafts.some((d) => (d.reply ? !this.detail : this.diffText == null))) {
      this.sendError = L("差分とコメントを読み終えていないので、下書きを行に付けて送れません。読み込みが終わってから（失敗しているときは PR を開き直してから）送ってください。", "The diff and the comments have not been read, so the drafts can't be put on their lines. Send once they are (open the pull request again if reading failed).");
      this.confirm = null; cx.notify(); return;
    }
    const lost = drafts.filter((d) => !this.anchored(d));
    const summary = this.reviewBody.value();
    const body = [summary.trim(), ...(lost.length ? [L("行に貼り直せなかったコメント:", "Comments that no longer fit a line:"), ...lost.map((d) => `- \`${d.path}:${d.line}\`${d.reply ? L(`（${d.to ?? ""} への返信）`, ` (reply to ${d.to ?? ""})`) : ""} ${d.body}`)] : [])].filter(Boolean).join("\n\n");
    const comments = drafts.filter((d) => !d.reply && this.anchored(d)).map(({ path, line, side, body, startLine }) => ({ path, line, side, body, ...(startLine != null ? { start_line: startLine, start_side: side } : {}) }));
    const replies = drafts.filter((d) => d.reply && this.anchored(d)).map((d) => ({ to: d.reply, body: d.body }));
    if (event === "COMMENT" && !body && !comments.length && !replies.length) { this.sendError = L("送る内容がありません。本文か行コメントを書いてください。", "Nothing to send: write a summary or a line comment."); this.confirm = null; cx.notify(); return; }
    this.sending = true;
    this.sendError = null;
    const found = this.research;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await submitReview(pr, { event, body, comments, replies });
        // What was written while it was on its way stays: only what went out is gone.
        this.removeDrafts(pr.url, drafts);
        const here = this.picked?.url === pr.url;
        if (here && this.reviewBody.value() === summary) this.reviewBody.set_value("");
        if (this.summaries[pr.url] === summary) delete this.summaries[pr.url];
        if (here && this.side === "send") this.side = null;
        // The findings sent count as drafted still, though their drafts are gone.
        const key = found && `${pr.url}@${found.sha}`, made = drafts.filter((d) => d.finding).map((d) => [d.finding, "drafted"]);
        if (key && made.length) { this.researchDone[key] = { ...(this.researchDone[key] ?? {}), ...Object.fromEntries(made) }; save("research-done", this.researchDone); }
        notify({ title: event === "APPROVE" ? L("Approve しました", "Approved") : L("レビューを送信しました", "Review submitted"), body: L(`${pr.repoName} #${pr.number}（行コメント ${comments.length} 件・返信 ${replies.length} 件）`, `${pr.repoName} #${pr.number} (${comments.length} line comments, ${replies.length} replies)`), level: "info" });
        this.rebuild();
        this.readLists(cx);
        this.readAgain(pr, cx);
      } catch (e) {
        // A write that errors may still have arrived: GitHub is the place to look before retrying.
        const why = `${String(e?.message ?? e)}${L("（届いたかどうかは GitHub で確かめてから、送り直してください）", " (check on GitHub whether it arrived before sending again)")}`;
        if (this.picked?.url === pr.url) this.sendError = why;
        else notify({ title: L(`#${pr.number} へのレビューを送れませんでした`, `The review of #${pr.number} was not sent`), body: `${pr.repoName}: ${why.slice(0, 300)}`, level: "warning" });
      }
      this.sending = false;
      this.confirm = null;
      cx.notify();
    });
  }

  // An agent's session about this pull request, in a tab shown on the right.
  // The tab of this pull request's session, while it runs (closing the pane leaves it running).
  chatName(pr) { return `${pr.local ? nameOf(pr) : `${pr.repoName}#${pr.number}`}${CHAT_SUFFIX}`; }
  chatTab(pr = this.picked) {
    if (!pr) return null;
    const names = [this.chatName(pr), `${pr.repoName}#${pr.number}${OLD_CHAT_SUFFIX}`];
    const tabs = spaces().flatMap((sp) => sp.tabs).filter((x) => names.includes(x.name));
    return tabs.find((x) => x.status) ?? tabs[0] ?? null;
  }

  // The agent of a session's tab still runs (or was started a moment ago): a question can go to it. When it
  // ended, the tab is a shell, which would run the question as a command.
  chatAlive(tab) { return Boolean(tab.status) || Date.now() - (this.askedAt[tab.name] ?? 0) < 60000; }

  // The questions "Ask" offers: yours from config.json, else the screen's two.
  prompts() { return this.config?.prompts ?? defaultPrompts(); }

  // "Ask" shows the questions. With a session already running for this pull request, its
  // pane opens again on it at the same time (closing the pane leaves the session running).
  pressAsk() {
    this.askOpen = !this.askOpen;
    const tab = this.chatTab();
    if (!tab || !this.askOpen) return;
    run("layout.show", { id: "review-chat" });
    run("tab.select", { id: tab.id });
  }

  ask(preset, cx) {
    const pr = this.picked;
    const text = [...this.askLines.map((x) => `${x.at}${x.note ? L(`（${x.note}）`, ` (${x.note})`) : ""}\n${x.code}`), preset.ask].join("\n\n");
    this.askLines = [];
    const tab = this.chatTab(pr);
    this.askOpen = false;
    if (tab && this.chatAlive(tab)) {
      // The running session already knows the pull request: the question goes into it as the next
      // message. `hc send` waits while something you typed there is still unsent.
      run("layout.show", { id: "review-chat" });
      run("tab.select", { id: tab.id });
      const its = panes().filter((p) => p.tab === tab.id && p.terminal), terminal = (its.find((p) => p.status) ?? its[0])?.terminal;
      if (!terminal) { notify({ title: L("質問を送れませんでした", "Could not send the question"), body: L(`${tab.name} のタブに端末が見つかりません。`, `The ${tab.name} tab has no terminal.`), level: "warning" }); return; }
      cx.spawn(async () => {
        const r = await hc(["send", terminal, text]);
        if (r.code !== 0) notify({ title: L("質問を送れませんでした", "Could not send the question"), body: (r.stderr.trim().split("\n")[0] || `exit ${r.code}`).slice(0, 200), level: "warning" });
      });
      return;
    }
    cx.spawn(async () => {
      const task = pr.local ? L(
        `${text}\n\nフォルダ: ${pr.dir}\nブランチ: ${pr.head}（${pr.base} から ${pr.baseSha.slice(0, 7)} で分かれたもの。PR はまだありません）\n\n読み取りだけで進めてください。ブランチの切り替え、ファイルの変更、コミットはしないでください。まず git status と git diff ${pr.baseSha.slice(0, 7)} で変更を確かめてください。`,
        `${text}\n\nFolder: ${pr.dir}\nBranch: ${pr.head} (left ${pr.base} at ${pr.baseSha.slice(0, 7)}; no pull request yet)\n\nOnly read: don't switch branches, change files or commit. Start with git status and git diff ${pr.baseSha.slice(0, 7)}.`) : L(
        `${text}\n\nPR: ${pr.url}\n題: ${pr.title}\n\n読み取りだけで進めてください。ブランチの切り替え、ファイルの変更、GitHub への投稿（コメント・レビュー・マージ）はしないでください。まず gh pr view と gh pr diff で内容を確かめてください。`,
        `${text}\n\nPR: ${pr.url}\nTitle: ${pr.title}\n\nOnly read: don't switch branches, change files, or post to GitHub (comments, reviews, merges). Start with gh pr view and gh pr diff.`);
      this.startChat(pr, (await cloneOf(pr)) ?? home(), task, cx);
    });
  }

  // A new session about it, in a tab shown on the right, with `task` as its first message.
  startChat(pr, folder, task, cx) {
    const name = this.chatName(pr);
    run("layout.show", { id: "review-chat" });
    this.askedAt[name] = Date.now();
    run("tab.new", { name, folder, argv: this.agentArgv(), task });
    // Once the tab exists, the pane is shown again: nothing else may have closed it meanwhile.
    cx.timer.after(600, () => run("layout.show", { id: "review-chat" }));
  }

  // ---- drawing: the list ---------------------------------------------------

  // An input with its hint drawn behind it while it is empty (an input's own hint can't change
  // language once made).
  // The list folded: a rail that opens it again, with how many wait for your review.
  rail(t) {
    const waiting = this.groups().find(({ g }) => g.id === "read")?.rows.length ?? 0;
    return v_flex().w(44).flex_none().h_full().pt(8).gap(8).items_center().bg(t.chrome).border_r(1).border_color(t.border)
      .child(div().id("list-unfold").w(28).h(28).flex_none().flex().items_center().justify_center().rounded(R.sm).cursor_pointer().hover((s) => s.bg(t.hover))
        .tooltip(withKey(L("PR 一覧を広げる", "Open the list"), "fold-list")).on_click((_e, cx) => { this.command("fold-list", cx); cx.notify(); })
        .child(ico("chevron-right", 16, t.muted)))
      .when(waiting > 0, (el) => el.child(div().id("rail-waiting").h(16).px(4).flex().items_center().rounded(R.full).bg(t.raised).text_size(11).text_color(t.muted)
        .tooltip(L(`レビューする PR ${waiting} 件`, `${waiting} to review`)).child(String(waiting))));
  }

  inputBox(id, state, hint, t) {
    return div().id(id).relative().flex_1().min_w(0).h(26).px(8).flex().items_center().rounded(R.sm).border(1).border_color(t.input).bg(t.background)
      .on_mouse_down("left", stop)
      .when(!state.value(), (el) => el.child(div().absolute().left(9).right(0).top(5).text_size(12).text_color(t.dim).truncate().child(hint)))
      .child(Input.new(state).flex_1().h_full().text_size(12).text_color(t.foreground));
  }

  list(t) {
    const prs = this.shown();
    const groups = this.groups();
    if (this.revealPick) {
      // Each group is a heading, then its rows: the opened one's place among the list's children.
      let at = 0, found = -1;
      for (const { rows } of groups) { const k = rows.findIndex((r) => r.pr.url === this.picked?.url); if (k >= 0) { found = at + 1 + k; break; } at += 1 + rows.length; }
      if (found >= 0) this.listScroll.scroll_to_item(found);
      this.revealPick = false;
    }
    const source = this.lists[this.tab] ?? [];
    const bots = source.filter((pr) => pr.bot).length;
    const pill = (id, label, on, onClick, tip) => div().id(id).h(24).px(8).flex_none().flex().items_center().rounded(R.sm).text_size(12)
      .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).cursor_pointer().hover((s) => s.bg(t.hover))
      .when(Boolean(tip), (el) => el.tooltip(tip)).on_click(onClick).child(label);
    const total = this.totals[this.tab] ?? source.length;
    const row = ({ pr, depth }) => {
      const [group, reason] = this.triage(pr);
      const g = GROUPS[GROUP_AT[group]];
      const on = this.picked?.url === pr.url;
      const [mark, ciText, ciColor] = ciOf(pr);
      const base = this.parent.get(pr.url);
      const decision = decisionOf(pr);
      // The open pull request a branch here has already.
      const of = pr.local ? [...this.all.values()].find((x) => x.repo === pr.repo && x.head === pr.head) : null;
      return h_flex().id(`pr-${pr.url}`).flex_none().pl(8 + depth * 16).pr(8).py(6).gap(6).items_start().rounded(8)
        .when(on, (el) => el.bg(t.selected)).cursor_pointer().hover((s) => s.bg(t.hover))
        .tooltip(`${g.label()}: ${reason}`)
        .on_click((_e, cx) => { this.openPr(pr, cx); })
        .when(depth > 0, (el) => el.child(div().pt(2).flex_none().child(ico("corner-down-right", 12, t.dim))))
        .child(v_flex().flex_1().min_w(0).gap(4)
          .child(div().text_size(12).text_color(pr.draft || group === "watch" ? t.muted : t.foreground).child(pr.title))
          .child(h_flex().gap(8).items_center().text_size(11).text_color(t.dim)
            .child(h_flex().min_w(0).gap(4).child(div().min_w(0).truncate().child(pr.repoName)).child(pr.local ? div().min_w(0).truncate().child(pr.head) : div().flex_none().child(`#${pr.number}`)))
            .child(pr.local ? div().flex_none().child(of ? `#${of.number}` : "") : div().min_w(0).truncate().child(pr.author))
            // Set in under its base, the base needs no saying; standing alone, it does.
            .when(Boolean(base) && depth === 0, (el) => el.child(div().flex_none().text_color(t.muted).child(`${L("ベース", "base")}: #${base?.number}`)))
            .when(pr.draft, (el) => el.child(div().flex_none().px(4).rounded(4).bg(t.raised).child("Draft")))
            .when(unsent(this.drafts[pr.url] ?? []).length > 0, (el) => el.child(ico("pencil", 12, t.accent)))
            .when(this.threads.has(pr.url), (el) => el.child(image("mods/pr-review/slack.svg").w(11).h(11).flex_none()))
            .child(div().flex_1())
            .when(Boolean(decision), (el) => el.child(div().flex_none().text_color(t[decision[1]]).child(decision[0])))
            .when(Boolean(pr.changed), (el) => el.child(div().flex_none().text_color(t.ansi3).child(L(`未コミット ${pr.changed}`, `${pr.changed} uncommitted`))))
            .when(!pr.local, (el) => el.child(div().id(`ci-${pr.url}`).flex_none().tooltip(ciText).child(ico(mark, 12, t[ciColor]))))
            .child(div().flex_none().child(ago(pr.updatedAt)))));
    };
    const tabs = this.tabs();
    return v_flex().w(this.widthOf("list")).flex_none().h_full().min_h(0).bg(t.chrome)
      .child(h_flex().id("list-tabs").h(36).flex_none().px(8).gap(4).items_center().border_b(1).border_color(t.border).overflow_x_scrollbar()
        .children(tabs.map((x) => pill(`tab-${x.id}`, `${x.label()} ${(this.lists[x.id] ?? []).filter((pr) => this.showBots || !pr.bot).length}`, this.tab === x.id, (_e, cx) => { this.setTab(x.id, cx); cx.notify(); }, x.query ?? x.tip()))))
      .child(h_flex().flex_none().px(8).py(6).gap(6).items_center().border_b(1).border_color(t.border)
        .child(this.inputBox("pr-search", this.search, L("絞り込み（review:approved なども）", "Filter (or review:approved …)"), t)
          .tooltip(L("題・番号・リポジトリ・作者で絞る。review:required / approved / changes、is:draft、ci:failing / passing、author:名前、repo:名前 も使えます", "Matches title, number, repository and author. Also: review:required / approved / changes, is:draft, ci:failing / passing, author:<login>, repo:<name>")))
        .child(pill("sort", SORTS.find((x) => x.id === this.sort).label(), false, (_e, cx) => { this.command("sort", cx); cx.notify(); }, L("グループの中の並べ方を切り替える（更新順 → 新しい順 → 古い順）", "Change the order within each group (Updated → Newest → Oldest)"))))
      .child(h_flex().flex_none().px(12).h(24).gap(8).items_center().text_size(11).text_color(t.dim)
        .child(div().child(this.tab === LOCAL.id && this.readingLocal ? L("ブランチを探しています…", "Looking for branches…") : total > source.length ? L(`${prs.length} 件（${total} 件中 ${source.length} 件まで取得）`, `${prs.length} (first ${source.length} of ${total})`) : L(`${prs.length} 件`, `${prs.length}`)))
        .child(div().flex_1())
        .when(bots > 0, (el) => el.child(div().id("bots").cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip(L("Renovate などの Bot が作った PR を表示する・隠す", "Show or hide pull requests opened by bots (Renovate and the like)"))
          .on_click((_e, cx) => { this.showBots = !this.showBots; save("bots", this.showBots); cx.notify(); })
          .child(this.showBots ? L(`Bot の ${bots} 件を隠す`, `Hide ${bots} by bots`) : L(`Bot の ${bots} 件も表示`, `Show ${bots} by bots`))))
        .child(div().id("lang").cursor_pointer().hover((s) => s.text_color(t.foreground))
          .tooltip(L("表示の言語を切り替える（日本語 → English → Mac に合わせる）", "Change the screen's language (日本語 → English → as the Mac)"))
          .on_click((_e, cx) => { this.setLanguage(({ ja: "en", en: "auto", auto: "ja" })[this.lang] ?? "auto", cx); cx.notify(); })
          .child(this.lang === "auto" ? L("言語: Mac", "Lang: Mac") : this.lang === "ja" ? "日本語" : "English"))
        .when(this.agents.length > 1 || !this.agents.some((a) => a.key === this.agent), (el) => el.child(div().id("agent").cursor_pointer().hover((s) => s.text_color(t.foreground))
          .tooltip(L(`下調べと「聞く」に使うエージェントを切り替える（${this.agents.map((a) => a.name).join(" → ") || "インストール済みのものを確認中"}）\n下調べは ${Object.values(AGENTS).map((x) => x.name).join("・")} でできます`, `Change the agent that researches and is asked (${this.agents.map((a) => a.name).join(" → ") || "checking what is installed"})\nResearch works with ${Object.values(AGENTS).map((x) => x.name).join(", ")}`))
          .on_click((_e, cx) => { const k = this.agents.findIndex((a) => a.key === this.agent); const next = this.agents[(k + 1) % this.agents.length]; if (next) this.setAgent(next.key); cx.notify(); })
          .child(this.agentOf().name)))
        .when(this.modelChoices().length > 1, (el) => el.child(div().id("agent-model").cursor_pointer().hover((s) => s.text_color(t.foreground))
          .tooltip(L(`${this.agentOf().name} のモデルを切り替える（下調べと「聞く」で使います）\n${this.modelChoices().map((m) => `${m === this.pickedModel() ? "●" : "○"} ${m.label}${m.label !== m.model ? `（${m.model}）` : ""}`).join("\n")}`, `Change ${this.agentOf().name}'s model (for research and Ask)\n${this.modelChoices().map((m) => `${m === this.pickedModel() ? "●" : "○"} ${m.label}${m.label !== m.model ? ` (${m.model})` : ""}`).join("\n")}`))
          .on_click((_e, cx) => { const all = this.modelChoices(); this.setModel(all[(all.indexOf(this.pickedModel()) + 1) % all.length].model); cx.notify(); })
          .child(this.pickedModel().label)))
        .child(div().id("reload").cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip(L("GitHub から取り直す", "Load again from GitHub"))
          .on_click((_e, cx) => this.readLists(cx)).child(this.loading ? L("更新中…", "Loading…") : L("更新", "Reload")))
        .child(div().id("list-fold").w(20).h(20).flex_none().flex().items_center().justify_center().rounded(R.sm).cursor_pointer().hover((s) => s.bg(t.hover))
          .tooltip(withKey(L("一覧を畳む", "Fold the list"), "fold-list")).on_click((_e, cx) => { this.command("fold-list", cx); cx.notify(); })
          .child(ico("chevron-left", 14, t.muted))))
      .when(Boolean(this.listError || this.configError), (el) => el.child(div().mx(8).mb(6).px(12).py(8).flex_none().rounded(8).bg(t.blocked + "1f").border(1).border_color(t.blocked + "66").text_size(12).text_color(t.foreground).child([this.listError, this.configError].filter(Boolean).join("\n"))))
      .child(v_flex().id("pr-list").flex_1().min_h(0).px(6).pb(6).gap(2).overflow_y_scrollbar().track_scroll(this.listScroll)
        .children(groups.flatMap(({ g, rows }) => [
          h_flex().flex_none().px(6).pt(10).pb(4).gap(6).items_center().border_b(1).border_color(t.border).text_size(11)
            .child(div().font_bold().text_color(t.foreground).child(g.label()))
            .child(div().h(16).px(4).flex().items_center().rounded(R.full).bg(t.raised).text_color(t.muted).child(String(rows.length)))
            .child(div().min_w(0).truncate().text_color(t.dim).child(g.hint())),
          ...rows.map(row),
        ]))
        .when(prs.length === 0 && !this.listError, (el) => el.child(div().px(8).py(12).text_size(12).text_color(t.dim)
          .child(this.loading ? L("GitHub から読み込み中…", "Loading from GitHub…") : L("この条件に合う PR はありません。", "No pull requests match.")))));
  }

  // ---- drawing: one pull request -------------------------------------------

  head(t) {
    const pr = this.picked;
    const drafts = unsent(this.draftsOf()).length;
    const [mark, ciText, ciColor] = ciOf(pr);
    const decision = decisionOf(pr);
    const agent = this.agentOf();
    const keyed = keyedLabel(t);
    // A status tag: a dot (or an icon) and its word, so the state never rests on color alone.
    const chip = (label, color, icon = null) => h_flex().flex_none().px(6).h(20).gap(6).items_center().rounded(R.sm).bg(color + "26").text_size(11).text_color(t.foreground)
      .child(icon ? ico(icon, 12, color) : div().size(8).flex_none().rounded(R.full).bg(color)).child(label);
    const button = (id, label, tip, on, onClick) => div().id(id).flex_none().px(8).h(24).flex().items_center().rounded(R.sm).text_size(12)
      .bg(on ? t.selected : t.surface).text_color(on ? t.foreground : t.muted).border(1).border_color(t.border)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click(onClick).child(label);
    // The one thing to do here, filled: submitting a review, or merging your own pull request.
    const primary = (id, label, tip, on, onClick) => div().id(id).flex_none().px(8).h(24).flex().items_center().rounded(R.sm).text_size(12)
      .bg(t.solid).text_color(t.solid_foreground).border(1).border_color(on ? t.foreground : t.solid)
      .cursor_pointer().hover((s) => s.opacity(0.85)).tooltip(tip).on_click(onClick).child(label);
    // A line between groups of buttons that do different kinds of things.
    const sep = () => div().w(1).h(16).mx(4).flex_none().bg(t.border);
    // What the main pane shows, one of three: the diff, the code, the tests.
    const shows = this.view === "code" ? "code" : this.view === "tests" && this.tests?.scope !== "file" ? "tests" : "diff";
    const leave = (cx) => { if (this.view === "code") this.toggleCode(cx); else if (this.view === "tests") { this.keepUnsent(); this.view = "diff"; } };
    const segment = (id, label, tip, on, onClick) => div().id(id).flex_none().px(10).h(20).flex().items_center().rounded(R.sm).text_size(12)
      .bg(on ? t.selected : "#00000000").text_color(on ? t.foreground : t.muted).when(on, (el) => el.font_medium())
      .when(!on, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))).tooltip(tip)
      .on_click((_e, cx) => { if (!on) { onClick(cx); cx.notify(); } }).child(label);
    const views = h_flex().id("b-views").flex_none().p(1).gap(1).items_center().rounded(R.sm).border(1).border_color(t.border).bg(t.surface)
      .child(segment("b-diff", L("差分", "Diff"), L("変更を差分で見る", "See the changes as a diff"), shows === "diff", (cx) => leave(cx)))
      .child(segment("b-code", keyed(L("コード", "Code"), "code"), withKey(L("変更後のファイルを、いま見ている行で開く（名前を選んで F12 で定義へ）", "Open the changed file at this line (pick a name and press F12 for its definition)"), "code"), shows === "code",
        (cx) => { if (this.view === "tests") { this.keepUnsent(); this.view = "diff"; } this.toggleCode(cx); }))
      .child(segment("b-tests", L("テスト", "Tests"), L("テストをケースの一覧で見る（この PR で増えた・変わった・消えたケースと、全体）", "See the tests as a list of cases (those this pull request adds, changes or removes, and all of them)"), shows === "tests",
        () => { if (this.view === "code") this.view = "diff"; this.toggleTests(this.tests?.scope === "all" ? "all" : "pr"); }));
    return v_flex().flex_none().px(16).py(8).gap(6).border_b(1).border_color(t.border)
      // The buttons go under a title they leave too little room for, and on to another row rather than out
      // of sight: with a pane open beside the diff, this is half as wide.
      .child(h_flex().gap(6).items_center().flex_wrap()
        .child(div().flex_1().flex_basis(320).min_w(0).truncate().text_size(14).font_bold().text_color(t.foreground).child(pr.title))
        .child(h_flex().min_w(0).gap(6).items_center().flex_wrap()
          .when(this.threads.has(pr.url), (el) => el.child(button("b-slack", h_flex().gap(6).items_center().child(image("mods/pr-review/slack.svg").w(12).h(12).flex_none()).child("Slack"), `${L("Slack でこの PR のスレッドを開く", "Open this pull request's Slack thread")}\n${this.threads.get(pr.url)}`, false, () => exec("open", [this.threads.get(pr.url)]))))
          .when(this.threads.has(pr.url), (el) => el.child(sep()))
          .child(views)
          .child(sep())
          .child(button("b-info", keyed(L("情報", "Details"), "info"), withKey(L("本文・コミット・レビュー・チェックを見る", "Description, commits, reviews and checks"), "info"), this.side === "info", (_e, cx) => { this.side = this.side === "info" ? null : "info"; cx.notify(); }))
          .child(this.researchButton(t, button))
          .when(Boolean(this.research?.findings.length), (el) => el.child(button("b-research-copy", L("全部コピー", "Copy all"), L("下調べを全部、ファイルと行つきでコピー", "Copy every finding, with its file and line"), false, (_e, cx) => this.copyFindings(this.research.findings, cx))))
          .child(button("b-ask", L(`${agent.name} に聞く`, `Ask ${agent.name}`), this.chatTab() ? L("この PR の会話を右に開き、続けて聞く", "Open this pull request's session on the right and ask on") : L(`この PR について ${agent.name} に聞く（右に開きます。エージェントは PR 一覧の下で切り替えられます）`, `Ask ${agent.name} about this pull request (opens on the right; change the agent below the list)`), this.askOpen, (_e, cx) => { this.pressAsk(); cx.notify(); }))
          .child(sep())
          .child(pr.local ? primary("b-send", keyed(`${L("エージェントに渡す", "Hand to an agent")}${drafts ? ` ${drafts}` : ""}`, "send"), withKey(L("行コメントと全体への指示を、このフォルダで動くエージェントに渡して直してもらう", "Hand the line comments and what you write about the whole to an agent working in this folder"), "send"), this.side === "send", (_e, cx) => { this.command("send", cx); cx.notify(); })
            : (pr.mine ? button : primary)("b-send", keyed(drafts ? `${L("レビューを送信", "Submit review")} ${drafts}` : L("レビューを送信", "Submit review"), "send"), withKey(L("行コメントと本文を 1 回のレビューとして送る・Approve する", "Send the line comments and a summary as one review, or approve"), "send"), this.side === "send", (_e, cx) => { this.side = this.side === "send" ? null : "send"; this.confirm = null; cx.notify(); }))
          // Your own pull request: merged from here (merge.js), and its failed CI run again.
          .when(pr.mine && failing(pr), (el) => el.child(button("b-rerun", this.rerunning === pr.url ? L("再実行中…", "Starting…") : L("CI を再実行", "Run CI again"),
            L("この commit で失敗した GitHub Actions の、失敗したジョブを再実行する", "Run the failed jobs of this commit's failed GitHub Actions again"), false, (_e, cx) => rerunCi(this, pr, cx))))
          .when(pr.mine && !pr.local, (el) => el.child(primary("b-merge", L("マージ", "Merge"), L("GitHub がマージできると言えば、ここからマージする（スタックは下からまとめて）", "Merge from here when GitHub says it can (a stack together, from the bottom)"),
            this.side === "merge", (_e, cx) => { this.side = this.side === "merge" ? null : "merge"; this.confirm = null; if (this.side === "merge") loadMerge(this, pr, cx); cx.notify(); })))))
      .child(h_flex().gap(8).items_center().flex_wrap().text_size(12).text_color(t.muted)
        .child(div().flex_none().child(pr.local ? pr.repo : `${pr.repo} #${pr.number}`))
        .when(!pr.local, (el) => el.child(div().flex_none().child(pr.author)))
        .child(div().flex_none().text_color(t.dim).child(`${pr.head} → ${pr.base}`))
        .child(div().flex_none().text_color(t.ansi2).child(`+${pr.add}`))
        .child(div().flex_none().text_color(t.ansi1).child(`−${pr.del}`))
        .child(div().flex_none().child(L(`${pr.files} ファイル`, `${pr.files} files`)))
        .when(pr.draft, (el) => el.child(chip("Draft", t.dim)))
        .when(Boolean(decision), (el) => el.child(chip(decision[0], t[decision[1]])))
        .when(Boolean(pr.changed), (el) => el.child(chip(L(`未コミット ${pr.changed}`, `${pr.changed} uncommitted`), t.ansi3)))
        .when(!pr.local, (el) => el.child(chip(ciText, t[ciColor], mark)))
        .when(Boolean(this.research?.findings.length), (el) => el.children(["must", "should", "nit"]
          .map((v) => [v, this.research.findings.filter((f) => f.severity === v).length]).filter(([, n]) => n)
          .map(([v, n]) => chip(`${v === "nit" ? "nits" : v} ${n}`, findingColor({ severity: v }, t), SEVERITY_ICON[v]))))
        .child(div().id("open-pr").flex_none().ml_auto().px(8).h(24).flex().items_center().gap(6).rounded(R.sm).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(pr.local ? pr.dir : pr.url).on_click(() => exec("open", [pr.local ? pr.dir : pr.url]))
          .child(pr.local ? L("フォルダを開く", "Open the folder") : L("GitHub で開く", "Open on GitHub")).child(svg("mods/pr-review/icons/external-link.svg").size(12).flex_none())))
      // The questions to start with, and a box to ask anything (Enter sends), on a line of its own where there is no room beside them.
      .when(this.askOpen, (el) => el.child(h_flex().gap(6).items_center().flex_wrap().pt(2).text_size(12)
        .children(this.askLines.map((x, i) => h_flex().id(`ask-lines-${i}`).flex_none().max_w(280).h(24).pl(8).pr(4).gap(4).items_center().rounded(R.sm).bg(t.selection).text_color(t.foreground).tooltip(`${x.at}${x.note ? ` ${x.note}` : ""}`)
          .child(div().min_w(0).truncate().child(x.at.split("/").pop()))
          .child(div().id(`ask-drop-${i}`).size(16).flex_none().flex().items_center().justify_center().rounded(R.sm).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(L("この行を外す", "Leave these lines out"))
            .on_click((_e, cx) => { this.askLines.splice(i, 1); cx.notify(); }).child(ico("x", 12, t.muted)))))
        .children(this.prompts().map((p, i) => div().id(`ask-${i}`).flex_none().px(8).h(24).flex().items_center().rounded(R.sm).bg(t.raised).text_color(t.foreground)
          .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(p.ask).on_click((_e, cx) => this.ask(p, cx)).child(p.label)))
        .child(this.inputBox("ask-box", this.askInput, L(`${agent.name} に聞く（Enter で送る）`, `Ask ${agent.name} (Enter sends)`), t).flex_basis(200))));
  }

  // The header's research button. Before the research: starts it. While the agent reads: says so.
  // After: how many findings are handled, and a press shows or hides them in the diff
  // (Shift+press asks again, as `pr-review.research` does).
  researchButton(t, button) {
    const keyed = keyedLabel(t);
    const pr = this.picked;
    const r = this.research;
    const what = pr.mine
      ? L("食い違い、理由をコメントで書いておくべき場所、設計書や ADR から補足できる場所", "mismatches, places whose reason should be written down, and ones a design document or ADR explains")
      : L("食い違いと、理由が書かれていない場所", "mismatches, and choices whose reason isn't written down");
    if (this.researching.has(pr.url)) {
      return div().id("b-research").flex_none().px(8).h(24).flex().items_center().gap(6).rounded(R.sm).text_size(12).bg(t.surface).text_color(t.muted).border(1).border_color(t.border)
        .tooltip(L("エージェントが PR を読んでいます（1〜数分）。ほかの PR に移っても続きます。", "The agent is reading the pull request (a minute or more). It goes on if you open another one."))
        .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.muted).spin(900))
        .child(L("下調べ中", "Researching"));
    }
    if (!r) {
      const agent = this.agentOf(), set = this.researchSet();
      const how = AGENTS[this.agent]
        ? `${L("モデル", "Model")}: ${set.model ?? L(`${agent.name} の設定のまま`, `${agent.name}'s own`)}${set.effort ? `（effort ${set.effort}）` : ""}`
        : L(`${agent.name} では下調べできません。PR 一覧の下で ${Object.values(AGENTS).map((x) => x.name).join("・")} に切り替えてください。`, `${agent.name} can't research: pick ${Object.values(AGENTS).map((x) => x.name).join(", ")} below the list.`);
      return button("b-research", keyed(L("下調べ", "Research"), "press-research"), `${withKey(L(`${agent.name} に PR を読ませて、${what}を差分に挙げる。挙がったものはクリックで行コメントの下書きにできます。`, `Have ${agent.name} read the pull request and point out ${what} in the diff. Click one to make it a line-comment draft.`), "press-research")}\n${how}${this.researchError ? `\n\n${this.researchError}` : ""}`,
        false, (_e, cx) => { this.pressResearch(false, cx); cx.notify(); });
    }
    const handled = this.findingsDone(), done = Object.keys(handled).length;
    // The musts not yet drafted or dismissed, put first on the button; how many of each, in the tip.
    const mustLeft = r.findings.filter((f) => f.severity === "must" && !handled[f.id]).length;
    const each = ["must", "should", "nit"].map((v) => [v, r.findings.filter((f) => f.severity === v).length]).filter(([, n]) => n);
    const tip = [
      L(`${r.findings.length} 件のうち ${done} 件を下書きにしたか対応不要にしました（${new Date(r.at).toLocaleString("ja-JP")} に head ${r.sha.slice(0, 7)} を調べた結果）。`, `${done} of ${r.findings.length} drafted or dismissed (head ${r.sha.slice(0, 7)}, researched ${new Date(r.at).toLocaleString("en-US")}).`),
      each.length ? `${each.map(([v, n]) => `${v === "nit" ? "nits" : v} ${n}`).join(" · ")}${L("（nits は畳んであります）", " (nits start folded)")}` : null,
      [AGENTS[r.agent ?? "claude"]?.name ?? r.agent, r.models?.length ? `${L("モデル", "Model")}: ${r.models.join(", ")}` : null, r.effort ? `effort ${r.effort}` : null].filter(Boolean).join(" · "),
      r.docs?.length ? L(`PR からリンクされた文書: ${r.docs.filter((d) => d.read).length} 件を読みました${r.docs.some((d) => !d.read) ? `（読めなかったもの ${r.docs.filter((d) => !d.read).length} 件）` : ""}`, `Linked documents: ${r.docs.filter((d) => d.read).length} read${r.docs.some((d) => !d.read) ? ` (${r.docs.filter((d) => !d.read).length} could not be read)` : ""}`) : null,
      r.dropped ? L(`差分にない行を指した ${r.dropped} 件は除きました。`, `${r.dropped} pointing at lines outside the diff were left out.`) : null,
      withKey(this.showResearch ? L("クリックで差分から隠す", "Click to hide them in the diff") : L("クリックで差分に出す", "Click to show them in the diff"), "press-research"),
      keysOf("next-finding").length ? L(`${keysOf("next-finding").join(" / ")} で次、${keysOf("prev-finding").join(" / ")} で前の指摘へ`, `${keysOf("next-finding").join(" / ")}: next finding, ${keysOf("prev-finding").join(" / ")}: previous`) : null,
      L("Shift+クリックで調べ直す", "Shift+click to research again"),
      this.researchError,
    ].filter(Boolean).join("\n");
    return button("b-research", keyed(`${L("下調べ", "Research")}${mustLeft ? ` must ${mustLeft} ·` : ""} ${done}/${r.findings.length}`, "press-research"), tip, this.showResearch, (e, cx) => {
      this.pressResearch(Boolean(e?.modifiers?.shift), cx);
      cx.notify();
    });
  }

  // The files as a tree: folders in the order of their paths, a folder that holds only one folder
  // joined with it on one line (as editors do), its subfolders before its files. The code and its
  // tests are trees of their own (`files`); generated files come last, dimmed, by their whole path.
  // A folder folds when its line is pressed, in its own tree only (`key` names it in this.folded).
  fileTree(files, prefix = "") {
    const root = { dirs: new Map(), files: [] };
    for (const f of files) {
      const parts = f.path.split("/");
      let at = root;
      for (const dir of parts.slice(0, -1)) { if (!at.dirs.has(dir)) at.dirs.set(dir, { dirs: new Map(), files: [] }); at = at.dirs.get(dir); }
      at.files.push(f);
    }
    const out = [];
    const walk = (node, path, depth) => {
      for (const [name, sub] of [...node.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
        let label = name, full = path ? `${path}/${name}` : name, at = sub;
        while (at.files.length === 0 && at.dirs.size === 1) { const [n, s] = [...at.dirs][0]; label += `/${n}`; full += `/${n}`; at = s; }
        out.push({ dir: full, key: prefix + full, label, depth });
        if (!this.folded.has(prefix + full)) walk(at, full, depth + 1);
      }
      for (const f of node.files) out.push({ file: f, depth });
    };
    walk(root, "", 0);
    return out;
  }

  filesPane(t, over) {
    const marks = !this.part?.commit, since = Boolean(this.part) && marks;
    const chip = (id, label, tip, on, go) => div().id(id).flex_none().h(20).px(6).flex().items_center().rounded(R.sm).bg(on ? t.selected : "#00000000").text_color(on ? t.foreground : t.muted)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click((_e, cx) => { if (on) this.showPart(null, cx); else go(cx); cx.notify(); }).child(label);
    const read = this.files.filter((f) => this.isViewed(f)).length;
    const drafted = new Set(this.draftsOf().map((d) => d.path));
    // How many comments GitHub has on each file's lines: the diff shows one file, so the list says where the talk is.
    const talks = new Map();
    for (const c of this.detail?.threads ?? []) if (!c.outdated && (c.whole || c.line != null)) talks.set(c.path, (talks.get(c.path) ?? 0) + 1);
    // The research's findings on each file not yet drafted or dismissed, most severe first, while
    // they are shown in the diff: where to read first.
    const handled = this.findingsDone();
    const found = new Map();
    for (const f of this.showResearch ? this.research?.findings ?? [] : []) if (!handled[f.id]) found.set(f.path, [...(found.get(f.path) ?? []), f]);
    for (const list of found.values()) list.sort((a, b) => severityRank(a) - severityRank(b));
    const fileRow = (f, i, depth, whole) => {
      const viewed = this.isViewed(f);
      const name = whole ? f.path : f.path.split("/").pop();
      const shown = (this.view === "code" ? this.code?.path : this.file) === f.path;
      const talk = talks.get(f.path) ?? 0;
      const finds = found.get(f.path) ?? [];
      return h_flex().id(`f-${i}-${f.path}`).h(24).flex_none().pl(4 + depth * 12).pr(8).gap(6).items_center().rounded(4).text_size(12)
        .when(shown, (el) => el.bg(t.selected))
        .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(`${f.path}\n${this.view === "code" ? L("クリックで開く・⌘クリックで右の列に並べて開く", "Click to open · ⌘-click to open beside, in a right column") : L("クリックでこのファイルを開く", "Click to open this file")}`)
        .on_click((e, cx) => {
          if (this.view === "code" && e?.modifiers?.platform) this.openSide(f.path, cx);
          else this.showFile(f.path, cx);
          cx.notify();
        })
        .when(marks, (el) => el.child(div().id(`v-${i}-${f.path}`).w(20).h(20).flex_none().flex().items_center().justify_center().rounded(4)
          .hover((s) => s.bg(t.selected)).tooltip(viewed ? L("確認済みの印を外す（GitHub の Viewed）", "Unmark as viewed (GitHub's Viewed)") : L("確認済みにする（GitHub の Viewed）", "Mark as viewed (GitHub's Viewed)"))
          .on_click((_e, cx) => { cx.stop_propagation(); this.toggleViewed(f, cx); cx.notify(); })
          .child(checkBox(viewed, t))))
        .child(div().flex_1().min_w(0).truncate().text_color(viewed || f.generated ? t.dim : t.foreground).child(name))
        .when(f.added, (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi2).child(L("追加", "Added"))))
        .when(f.deleted, (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi1).child(L("削除", "Deleted"))))
        .when(f.renamed && f.add + f.del === 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(L("名前の変更", "Renamed"))))
        .when(talk > 0, (el) => el.child(div().id(`talk-${i}`).flex_none().px(4).h(16).flex().items_center().rounded(R.full).bg(t.raised).text_size(11).text_color(t.muted).tooltip(L(`行コメント ${talk} 件`, `${talk} line comment(s)`)).child(String(talk))))
        .when(finds.length > 0, (el) => {
          // Colored by the most severe; the tip says how many of each.
          const color = findingColor(finds[0], t);
          const each = [...new Set(finds.map((x) => findingLabel(x, this.research?.mine)))].map((label) => `${label} ${finds.filter((x) => findingLabel(x, this.research?.mine) === label).length}`);
          return el.child(h_flex().id(`find-${i}`).flex_none().px(4).h(16).gap(3).items_center().rounded(R.full).bg(color + "26").border(1).border_color(color + "66").text_size(11).text_color(color)
            .tooltip(`${L(`下調べ ${finds.length} 件（下書きにも対応不要にもしていないもの）`, `${finds.length} finding(s) not drafted or dismissed`)}\n${each.join("\n")}`)
            .child(ico(SEVERITY_ICON[finds[0].severity] ?? "circle-help", 10, color))
            .child(finds[0].severity === "must" ? `must ${finds.filter((x) => x.severity === "must").length}` : String(finds.length)));
        })
        .when(drafted.has(f.path), (el) => el.child(ico("pencil", 12, t.accent)))
        .when(f.add > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi2).child(`+${f.add}`)))
        .when(f.del > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
    };
    const dirRow = (d, i) => h_flex().id(`d-${i}-${d.dir}`).h(24).flex_none().pl(4 + d.depth * 12).pr(8).gap(4).items_center().rounded(4).text_size(12).text_color(t.muted)
      .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(d.dir)
      .on_click((_e, cx) => { if (this.folded.has(d.key)) this.folded.delete(d.key); else this.folded.add(d.key); cx.notify(); })
      .child(ico(this.folded.has(d.key) ? "chevron-right" : "chevron-down", 12, t.dim))
      .child(div().min_w(0).truncate().child(`${d.label}/`));
    const tree = this.fileTree(this.files.filter((f) => !f.generated && !f.test));
    const tests = this.fileTree(this.files.filter((f) => f.test), "test:");
    const testCount = this.files.filter((f) => f.test).length;
    const generated = this.files.filter((f) => f.generated);
    // A group's heading: what follows is tests, or what a tool wrote.
    const heading = (label, tip) => div().flex_none().px(6).pt(10).pb(2).text_size(11).font_medium().text_color(t.muted).tooltip(tip).child(label);
    // Over the diff: a third of the height at most, and less, to its heading and a line, before the diff is short of its own (`center`).
    return v_flex().flex_none().min_h(0).when(!over, (el) => el.w(this.widths.files)).when(over, (el) => el.max_h("30%").min_h(this.filesMin ?? FILES_MIN).flex_shrink(1000).border_b(1).border_color(t.border))
      .child(h_flex().h(28).flex_none().pl(12).pr(6).gap(2).items_center().text_size(11).text_color(t.muted).border_b(1).border_color(t.border)
        .child(marks ? div().flex_1().min_w(0).truncate().tooltip(L("GitHub の Viewed の印", "GitHub's Viewed marks")).child(`${L("確認済み", "Viewed")} ${read} / ${this.files.length}`)
          : div().flex_1().min_w(0).truncate().child(L(`ファイル ${this.files.length}`, `${this.files.length} file${this.files.length === 1 ? "" : "s"}`)))
        .when(this.sinceReview(), (el) => el.child(chip("part-since", L("前回以降", "Since"), withKey(this.picked.local ? L("エージェントに渡したあとに変わったところだけを見る", "Only what changed since you handed it over") : L("前回の自分のレビューのあとに変わったところだけを見る", "Only what changed since your last review"), "since-review"), since, (cx) => this.showPart({ commit: null }, cx))))
        .when((this.detail?.commits.length ?? 0) > 1, (el) => el.child(chip("part-commits", L("コミット", "Commits"), withKey(L("コミットを 1 つずつ見る", "One commit at a time"), "next-commit"), !marks, (cx) => this.stepCommit(1, cx)))))
      .child(v_flex().id("files-scroll").flex_1().min_h(0).p(4).overflow_y_scrollbar()
        .children(tree.map((x, i) => (x.dir ? dirRow(x, i) : fileRow(x.file, i, x.depth, false))))
        .when(testCount > 0, (el) => el
          .child(heading(`${L("テスト", "Tests")} ${testCount}`, L("テストのコードとデータ（_test.go・testdata/・.test.ts・.spec.ts など）", "Test code and data (_test.go, testdata/, .test.ts, .spec.ts, ...)")))
          .children(tests.map((x, k) => (x.dir ? dirRow(x, tree.length + k) : fileRow(x.file, tree.length + k, x.depth, false)))))
        .when(generated.length > 0, (el) => el
          .child(heading(`${L("自動生成", "Generated")} ${generated.length}`, L("ツールが書いたファイル（生成コード・ロックファイル・API 定義・スナップショットなど）", "Files a tool writes (generated code, lock files, API descriptions, snapshots)")))
          .children(generated.map((f, k) => fileRow(f, tree.length + tests.length + k, 0, true)))));
  }

  diffRow(row, i, t) {
    const { kind } = row;
    // The + shows while the pointer is on it. It carries an id so it gets a hover state of its own;
    // the content redraws as the pointer moves along the start of the lines (below), which is what
    // lets a row of the list repaint that state.
    const plus = (on, side = "") => div().id(`plus-${i}${side}`).w(20).h(ROW_H).flex_none().flex().items_center().justify_center()
      .when(on, (e) => e.opacity(i === this.hoverRow ? 1 : 0).rounded(R.sm).bg(t.accent).text_color(t.accent_foreground).cursor_pointer().hover((s) => s.opacity(1)).child("+"));
    if (kind === "pair") {
      // Before on the left, after on the right; a side with no line of its own stays blank.
      // A long line wraps within its half; the line number and mark stand on its first row.
      // The + at the start of a line comments on it; it shows when the pointer is on it.
      const half = (r, left) => {
        const changed = r && r.kind === (left ? "-" : "+");
        const number = !r ? "" : left ? (r.kind === "-" ? r.number : r.old) : r.number;
        const pieces = (left ? row.l : row.r).slice(0, row.lines);
        // Where each wrapped piece starts in the line, for the part of it selected.
        const starts = [];
        pieces.reduce((n, p) => { starts.push(n); return n + p.reduce((m, sg) => m + [...sg.text].length, 0); }, 0);
        return div().flex().flex_row().flex_1().min_w(0).h_full().gap(8).overflow_hidden()
          .when(changed, (e) => e.bg((left ? t.ansi1 : t.ansi2) + "18")).when(!r, (e) => e.bg(t.surface))
          .when(this.inRange(r), (e) => e.bg(t.accent + "2e"))
          .child(plus(r?.line != null, left ? "l" : "r"))
          .child(div().w(40).h(ROW_H).flex_none().text_right().text_color(t.muted).child(number === undefined ? "" : String(number)))
          .child(div().w(8).h(ROW_H).flex_none().text_color(left ? t.ansi1 : t.ansi2).child(changed ? r.kind : ""))
          .child(v_flex().flex_1().min_w(0).when(Boolean(r), (e) => e.cursor_text()).children(pieces.map((p, k) => h_flex().h(ROW_H).flex_none().whitespace_nowrap().overflow_hidden()
            .children(p.length ? this.codeLine(p, t, r ? this.selIn(left ? "l" : "r", i, starts[k], p.reduce((m, sg) => m + [...sg.text].length, 0)) : null) : [div().child(" ")]))));
      };
      return h_flex().w_full().h(this.sizes[i]).flex_none().items_start()
        .child(half(row.left, true))
        .child(div().w(1).h_full().flex_none().bg(t.border))
        .child(half(row.right === row.left ? row.right : row.right, false));
    }
    if (kind === "@") {
      // A hunk's header shows the hidden lines above it on a press, the row after the last hunk those
      // below (expand.js); before the file is read, or with nothing hidden, it is only the header.
      const more = row.tail ? row.below : row.above ?? 0;
      // All of it when it fits in one press; else one press's worth, and how many are left.
      const n = Math.min(more, STEP), left = more > STEP ? L(`（残り ${more} 行）`, ` (${more} left)`) : "";
      const label = !more ? null : row.tail ? L(`下の ${n} 行を表示${left}`, `Show ${n} lines below${left}`) : L(`上の ${n} 行を表示${left}`, `Show ${n} lines above${left}`);
      return h_flex().id(`hunk-row-${i}`).w_full().px(12).h(ROW_H).flex_none().gap(12).items_center().text_color(t.muted)
        .when(Boolean(more), (e) => e.bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .when(Boolean(label), (e) => e.child(h_flex().flex_none().gap(4).items_center()
          .child(svg(`mods/pr-review/icons/arrow-${row.tail ? "down" : "up"}.svg`).size(12).flex_none()).child(label)))
        .child(div().flex_1().min_w(0).truncate().child(row.text))
        .when(Boolean(this.current()?.fullError), (e) => e.tooltip(`${L("隠れている行を読めませんでした", "Could not read the hidden lines")}: ${this.current().fullError}`));
    }
    if (kind === "outdated-head") {
      return h_flex().w_full().h(this.sizes[i]).flex_none().pl(58).pt(12).gap(8).items_center().border_t(1).border_color(t.border).text_size(11)
        .child(div().flex_none().font_bold().text_color(t.muted).child(row.away ? L(`差分に出ていない行のコメント（${row.count}）`, `Comments on lines not shown (${row.count})`) : L(`古い行のコメント（${row.count}）`, `Comments on outdated lines (${row.count})`)))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(row.away ? L("この PR で変わっていない行に付いたもの", "On lines this pull request didn't change") : L("今の差分にない行に付いたもの。行番号はコメントしたときのもの", "On lines the diff no longer has; line numbers are from when they were written")));
    }
    // A chip on a card, for copying what it says unless `label` names something else. The list's rows take no
    // handlers: a press on it is told from one on the card by where it lands (chipPressed), so it is CHIP_W wide.
    const copy = (id, label = L("コピー", "Copy")) => div().id(id).flex_none().w(CHIP_W).h(16).flex().items_center().justify_center().rounded(R.sm).text_size(11).font_medium().text_color(t.muted)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).child(label);
    if (kind === "resolved") {
      const users = [...new Set(row.list.map((c) => `@${c.user}`))].join(", ");
      return this.foldedBox(row, i, t, [ico(row.open ? "chevron-down" : "chevron-right", 12, t.muted), ico("check", 12, t.ansi2),
        div().flex_none().font_bold().child(L("解決済み", "Resolved")), ...this.avatarsIn(row.list).map((p) => avatar(p, 14))],
        `${whereOld(row.old, row.list[0].line)}${users} · ${L(`${row.list.length} 件`, `${row.list.length} comment${row.list.length === 1 ? "" : "s"}`)}`,
        row.open ? L("クリックで閉じる", "click to fold") : L("クリックで開く", "click to open"), this.threadChips(row).length ? copy(`thread-resolve-${i}`, this.resolveWord(row.list)) : null);
    }
    if (kind === "finding-folded") {
      const f = row.finding;
      return this.foldedBox(row, i, t, [ico("chevron-right", 12, t.muted),
        div().flex_none().font_bold().child(row.how === "drafted" ? L("下書きにした", "Drafted") : row.how === "nit" ? `${L("下調べ", "Research")} · ${findingLabel(f, this.research?.mine)}` : L("対応不要にした", "Dismissed"))],
        f.title, L("クリックで開く", "click to open"));
    }
    if (kind === "thread" || kind === "draft" || kind === "finding") {
      // A finding neither drafted nor dismissed yet (a nit is folded, not done).
      const open = (r) => r.how == null || r.how === "nit";
      if (kind === "finding") {
        const f = row.finding, color = findingColor(f, t);
        const who = `${L("下調べ", "Research")} · ${findingLabel(f, this.research?.mine)}`;
        const chips = h_flex().flex_none().gap(CHIP_GAP)
          .child(copy(`finding-draft-${i}`, L("下書き", "Draft")))
          .when(open(row), (el) => el.child(copy(`finding-dismiss-${i}`, L("対応不要", "Dismiss"))))
          .child(copy(`finding-copy-${i}`));
        return this.commentBox(row, i, t, { who, color, title: color, bg: color + "14", indent: 0, action: chips });
      }
      const mine = kind === "draft";
      const who = mine ? `${row.draft.handed ? L(`${row.draft.startLine != null ? `${row.draft.startLine}〜${row.draft.line} 行の、` : ""}エージェントに渡したコメント（${ago(row.draft.handed)}）`, `${row.draft.startLine != null ? `Lines ${row.draft.startLine}–${row.draft.line}: h` : "H"}anded to the agent (${ago(row.draft.handed)})`) : row.draft.reply ? L(`${row.draft.to ?? ""} への返信の下書き`, `Draft reply to ${row.draft.to ?? ""}`) : row.draft.startLine != null ? L(`${row.draft.startLine}〜${row.draft.line} 行への下書き`, `Draft on lines ${row.draft.startLine}–${row.draft.line}`) : L("下書き", "Draft")}${L("（未送信）・クリックで書き直す", " (not sent) · click to edit")}` : `${whereOld(row.old, row.comment.line)}${row.comment.user} · ${ago(row.comment.at)} · ${L("クリックで返信", "click to reply")}`;
      const indent = mine && row.draft.reply ? 24 : 0;
      if (mine) return this.commentBox(row, i, t, { who, ...(row.draft.handed ? { color: t.input, title: t.muted, bg: t.raised } : { color: t.accent, title: t.accent, bg: t.accent + "14" }), indent, action: copy(`draft-copy-${i}`) });
      // A comment of yours: its Delete chip, red and asking once more after the first press.
      const armed = this.deleteArmed === row.comment.id, busy = this.deleting === row.comment.id;
      const chips = { resolve: () => copy(`thread-resolve-${i}`, this.resolveWord(row.list)), edit: () => copy(`comment-edit-${i}`, L("編集", "Edit")),
        delete: () => div().id(`comment-delete-${i}`).flex_none().w(CHIP_W).h(16).flex().items_center().justify_center().rounded(R.sm).text_size(11).font_medium()
          .bg(armed ? t.ansi1 : "#00000000").text_color(armed ? t.background : t.ansi1).cursor_pointer().hover((s) => s.bg(armed ? t.ansi1 : t.ansi1 + "26"))
          .child(busy ? L("削除中", "Deleting") : armed ? L("もう一度", "Again") : L("削除", "Delete")) };
      const has = this.threadChips(row).reverse(), action = has.length ? h_flex().flex_none().gap(CHIP_GAP).children(has.map((c) => chips[c]())) : null;
      // (The whole of what a second press does takes a card 580 wide.)
      const again = this.commentWidth() < 580 ? L("削除すると戻せません", "Deletes it for good") : L("もう一度押すと GitHub からこのコメントを削除します（元に戻せません）", "Press again to delete this comment from GitHub (can't be undone)");
      return this.commentBox(row, i, t, { who: armed ? again : who, photo: this.avatarsIn([row.comment])[0],
        color: t.input, title: armed ? t.ansi1 : t.muted, bg: t.raised, indent, action });
    }
    return h_flex().w_full().h(ROW_H).flex_none().gap(12).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .when(this.inRange(row), (e) => e.bg(t.accent + "2e"))
      .child(plus(row.line != null))
      .child(div().w(40).flex_none().text_right().text_color(t.muted).child(row.number === undefined ? "" : String(row.number)))
      .child(div().w(8).flex_none().text_color(kind === "+" ? t.ansi2 : kind === "-" ? t.ansi1 : t.dim).child(kind === "+" || kind === "-" ? kind : ""))
      .child(h_flex().flex_1().min_w(0).whitespace_nowrap().overflow_hidden().when(["+", "-", " "].includes(kind), (e) => e.cursor_text()).children(this.codeLine(row.segs ?? [{ text: row.empty ? emptyText(row.empty) : row.text, kind: null }], t, this.selIn("one", i))));
  }

  // A comment, a draft or a finding in the diff: a box under its line, its heading and then its
  // text as formatComment wrapped it. `indent` moves a reply in under what it answers; `photo` is its writer's.
  commentBox(row, i, t, { who, photo = null, color, title, bg, indent, action = null }) {
    return h_flex().w_full().h(this.sizes[i]).flex_none().pl(58 + indent).py(4)
      .child(v_flex().w(this.commentWidth() - indent).flex_none().h_full().px(8).py(4).rounded(8).border(1).border_color(color).bg(bg).overflow_hidden()
        .child(h_flex().h(CARD_HEAD).flex_none().gap(6).items_center()
          .when(Boolean(photo), (el) => el.child(avatar(photo, 16)))
          .child(div().flex_1().min_w(0).text_size(11).font_bold().text_color(title).truncate().child(who))
          .when(Boolean(action) && !row.under, (el) => el.child(action)))
        .when(Boolean(action) && row.under, (el) => el.child(h_flex().h(CARD_HEAD).flex_none().items_center().justify_end().child(action)))
        .children(row.lines.map((line) => div().flex().flex_row().flex_none().h(COMMENT_LINE).whitespace_nowrap().overflow_hidden()
          .text_color(line.kind === "quote" ? t.muted : t.foreground)
          .when(line.kind === "quote", (el) => el.border_l(2).border_color(t.input).pl(QUOTE_PAD - 2))
          .when(line.kind === "code", (el) => el.bg(t.raised).px(6))
          .when(line.indent > 0, (el) => el.child(div().w(line.indent).flex_none()))
          .children(line.spans.length ? line.spans.map((sp) => div().flex_none()
            .when(Boolean(sp.bold), (el) => el.font_bold())
            .when(Boolean(sp.code), (el) => el.bg(t.raised).rounded(4).text_color(t.accent))
            .when(Boolean(sp.badge), (el) => { const c = TAGS.find((x) => x.id === sp.badge)?.color ?? t.dim; return el.bg(c + "40").rounded(4).text_color(t.foreground).mr(4); })
            .child(sp.text)) : [div().child(" ")]))));
  }

  // A thread or a finding folded to one line: what it is (`marks`), what about, how to open it, and a chip.
  foldedBox(row, i, t, marks, text, hint, chip = null) {
    return h_flex().w_full().h(this.sizes[i]).flex_none().pl(58).py(4)
      .child(h_flex().w(this.commentWidth()).flex_none().h_full().px(8).gap_x(6).items_center().rounded(8).border(1).border_color(t.border).bg(t.surface)
        .cursor_pointer().hover((s) => s.bg(t.hover)).text_size(11).text_color(t.muted)
        .children(marks)
        .when(row.under, (el) => el.flex_wrap().when(Boolean(chip), (e) => e.child(div().flex_1()).child(chip)).child(div().w_full().truncate().child(`${text} · ${hint}`)))
        .when(!row.under, (el) => el.child(div().flex_1().min_w(0).truncate().child(text)).child(div().flex_none().text_color(t.dim).child(hint)).when(Boolean(chip), (e) => e.child(chip))));
  }

  // While F12 or Shift+F12 waits for its answer (gopls can take seconds on a large module) or a file
  // is being read, the bar over the diff or the code says so: tinted in the accent color, with a line
  // pulsing along its bottom and a spinner saying what is awaited (busyChip).
  busyLook(bar, t) {
    if (!this.codeBusy) return bar;
    return bar.relative().bg(t.accent + "1f")
      .child(div().absolute().left(0).right(0).bottom(0).h(2).bg(t.accent).loop("opacity", { from: 0.15, to: 1, period: 900 }));
  }

  busyChip(t) {
    return h_flex().min_w(0).max_w(360).gap(6).items_center().pr(8).text_color(t.foreground)
      .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.accent).spin(900))
      .child(div().min_w(0).truncate().child(this.codeWait ?? L("読み込み中…", "Loading…")));
  }

  // The bar over the diff: the shown file, and what can be done with it.
  fileBar(t) {
    const keyed = keyedLabel(t);
    const f = this.current();
    const viewed = this.isViewed(f);
    const button = (id, label, tip, on, onClick) => div().id(id).flex_none().px(8).h(22).flex().items_center().rounded(4).text_size(12)
      .bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip).on_click(onClick).child(label);
    // Beside an open pane the diff is about a third as wide: what doesn't fit goes on to another row. The bar measures
    // itself, as it is also over the preview and a test file's cases, where the diff isn't there to be measured.
    const narrow = this.barNarrow();
    const path = div().flex_1().min_w(narrow ? 100 : 0).truncate().px(6).font_family(settings().font_family ?? "JetBrains Mono").text_color(viewed ? t.muted : t.foreground).child(f.path);
    return this.busyLook(h_flex().id("file-bar").min_h(28).flex_none().px(8).gap(4).items_center().border_b(1).border_color(t.border).text_size(12)
      .on_size_change((size, cx) => { this.barW = unzoom(size.width); if (this.barNarrow() !== narrow) cx.notify(); })
      .when(narrow, (el) => el.py(2).flex_wrap())
      .child(button("file-prev", keyed(L("前", "Prev"), "prev-file"), withKey(L("前のファイル", "Previous file"), "prev-file"), false, (_e, cx) => { this.stepFile(-1, cx); cx.notify(); }))
      .child(button("file-next", keyed(L("次", "Next"), "next-file"), withKey(L("次のファイル", "Next file"), "next-file"), false, (_e, cx) => { this.stepFile(1, cx); cx.notify(); }))
      .child(narrow ? this.pathOrSel(t, path, 100) : path)
      .when(f.added, (el) => el.child(div().flex_none().px(6).rounded(4).bg(t.ansi2 + "26").text_size(11).text_color(t.ansi2).child(L("追加", "Added"))))
      .when(f.deleted, (el) => el.child(div().flex_none().px(6).rounded(4).bg(t.ansi1 + "26").text_size(11).text_color(t.ansi1).child(L("削除", "Deleted"))))
      .when(f.renamed, (el) => el.child(div().min_w(0).max_w(260).truncate().text_size(11).text_color(t.muted).child(`← ${f.from ?? L("移動", "moved")}`)))
      // (Not over the preview or a test file's cases, which don't show the lines it marks.)
      .when(Boolean(this.mark) && this.view === "diff", (el) => {
        const uses = this.markRows().length;
        return el.child(h_flex().min_w(0).h(22).pl(8).pr(4).gap(4).items_center().rounded(R.sm).bg(t.accent + "26").text_size(12)
          .child(div().min_w(0).max_w(180).truncate().font_family(settings().font_family ?? "JetBrains Mono").text_color(t.foreground).child(this.mark))
          .child(div().flex_none().text_size(11).text_color(t.muted).child(L(`${uses} 行`, `${uses} lines`)))
          .child(div().id("mark-prev").flex_none().w(20).h(20).flex().items_center().justify_center().rounded(R.sm).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(L("前の使用箇所へ", "Previous use"))
            .on_click((_e, cx) => { this.stepMark(-1); cx.notify(); }).child(ico("chevron-left", 12, t.muted)))
          .child(div().id("mark-next").flex_none().w(20).h(20).flex().items_center().justify_center().rounded(R.sm).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(L("次の使用箇所へ", "Next use"))
            .on_click((_e, cx) => { this.stepMark(1); cx.notify(); }).child(ico("chevron-right", 12, t.muted)))
          .child(div().id("mark-clear").flex_none().w(20).h(20).flex().items_center().justify_center().rounded(R.sm).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(L("ハイライトを消す", "Clear the highlight"))
            .on_click((_e, cx) => { this.mark = null; cx.notify(); }).child(ico("x", 12, t.muted))));
      })
      .when(this.codeBusy, (el) => el.child(this.busyChip(t)))
      .child(this.selChip(t))
      .when(this.view !== "preview" && this.view !== "tests" && !this.twoFit(f), (el) => el.child(div().id("file-split-off").flex_none().px(8).h(22).flex().items_center().text_size(12).text_color(t.dim)
        .tooltip(!this.oneSided(f) ? L("差分の幅が狭いので、1 列で表示します。横に開いた欄を閉じるか、差分の幅を広げると、左右に並べられます。", "The diff is too narrow for two columns, so it is shown unified. Close or narrow the pane beside it to see the two sides side by side.")
          : L(`${f.added ? "追加されたファイル" : f.deleted ? "削除されたファイル" : f.del === 0 ? "追加だけの変更" : "削除だけの変更"}は片側しかないので、1 列で表示します。`, `${f.added ? "An added file" : f.deleted ? "A deleted file" : f.del === 0 ? "A change with only additions" : "A change with only deletions"} has one side, so it is shown unified.`)).child(L("1 列で表示", "Unified"))))
      .when(Boolean(previewKind(f)), (el) => el.child(button("file-preview", this.view === "preview" ? L("差分に戻る", "Back to diff") : L("プレビュー", "Preview"), L("Markdown を表示して、表示の上でコメントする", "Show the Markdown and comment on what it shows"), this.view === "preview", (_e, cx) => { togglePreview(this); this.keepUnsent(); cx.notify(); })))
      .when(isGoTest(f.path), (el) => el.child(button("file-tests", this.view === "tests" ? L("差分に戻る", "Back to diff") : L("ケース一覧", "Cases"), L("このテストファイルを、ケースの一覧で見る（変わったケースに印）", "See this test file as a list of its cases (changed ones marked)"), this.view === "tests", (_e, cx) => { this.toggleTests("file"); cx.notify(); })))
      .when(this.view !== "preview" && this.view !== "tests" && this.twoFit(f), (el) => el.child(button("file-split", keyed(this.split ? L("1 列にする", "Unified") : L("左右に並べる", "Split"), "split"), withKey(L("変更前と変更後を、左右に並べるか 1 列で見るか", "See before and after side by side, or unified"), "split"), this.split, (_e, cx) => { this.setSplit(!this.split); cx.notify(); })))
      .when(!this.part?.commit, (el) => el.child(h_flex().id("file-viewed").flex_none().h(22).px(8).gap(6).items_center().rounded(4).cursor_pointer().hover((s) => s.bg(t.hover))
        .tooltip(withKey(viewed ? L("確認済みの印を外す（GitHub の Viewed）", "Unmark as viewed (GitHub's Viewed)") : L("確認済みにして、次のファイルへ（GitHub の Viewed）", "Mark as viewed and go to the next file (GitHub's Viewed)"), "viewed"))
        .on_click((_e, cx) => { this.toggleViewed(f, cx); cx.notify(); })
        .child(checkBox(viewed, t))
        .child(div().text_color(viewed ? t.ansi2 : t.muted).child(L("確認済み", "Viewed")))
        .when(Boolean(keyOf("viewed")), (el) => el.child(div().text_size(11).opacity(0.7).text_color(viewed ? t.ansi2 : t.muted).child(keyOf("viewed"))))))
      // Every key of the review screen, as keys.json has them now.
      .child(div().id("file-keys").flex_none().h(22).px(6).flex().items_center().rounded(4).text_size(11).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip([...KEY_HELP.filter(([c]) => keyOf(c)).map(([c, ja, en]) => `${keysOf(c).join(" / ")}　${L(ja, en)}`), "", ...MOUSE_HELP.map(([ja, en]) => L(ja, en))].join("\n"))
        .child(L("キー", "Keys"))), t);
  }

  // Whether the file's bar has to go on to another row.
  barNarrow() { return (this.barW ?? 800) < 560; }

  // The path in a narrow bar, `min` wide at least; while text is selected, how much, in its place: on a row of its own that
  // would move the lines under the drag.
  pathOrSel(t, path, min) {
    return this.selRange() ? h_flex().flex_1().min_w(min).child(this.selChip(t, false).flex_shrink(1).min_w(0)) : path;
  }

  // While text is selected: how much, a button that copies it (as Cmd+C does), and one that asks about its lines. A `narrow` bar (the file's, when not
  // told) has it in the path's place.
  selChip(t, narrow = this.barNarrow()) {
    const text = narrow ? "" : this.selText();
    if (!text) return div();
    const part = (id, tip, go) => h_flex().id(id).h(22).px(8).gap(6).items_center().rounded(R.sm).bg(t.selection).text_size(12).text_color(t.foreground)
      .cursor_pointer().hover((s) => s.opacity(0.85)).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { go(cx); cx.notify(); });
    return h_flex().flex_none().gap(2)
      .child(part("sel-copy", L("選んだ文字をコピー（⌘C）", "Copy the selected text (⌘C)"), (cx) => this.copySel(cx)).min_w(0)
        .child(div().min_w(0).truncate().child(L(`${text.split("\n").length} 行を選択中`, `${text.split("\n").length} lines selected`)))
        .child(div().flex_none().font_medium().child(L("コピー", "Copy"))))
      .child(part("sel-ask", withKey(L("選んだ行を付けて、エージェントに聞く", "Ask the agent about the selected lines"), "ask-lines"), () => this.askSel()).flex_none().font_medium().child(L("聞く", "Ask")));
  }

  // The line between two panes: drag it to resize the pane it belongs to, double-click for the usual width.
  // `dir` is +1 when dragging right widens that pane, -1 when it narrows it.
  grip(t, pane, dir) {
    return div().id(`grip-${pane}`).w(GRIP_W).flex_none().self_stretch().flex().justify_center().cursor_col_resize()
      .tooltip(L("ドラッグで幅を変える（ダブルクリックで元の幅）", "Drag to resize (double-click for the usual width)"))
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation();
        // (The files and the side pane would leave their place where the usual width doesn't fit; the list is drawn as it fits.)
        if (e.click_count >= 2) { this.widths[pane] = pane === "list" ? PANES.list.start : Math.min(PANES[pane].start, this.widest(pane)); save("widths", this.widths); this.drag = null; }
        else this.drag = { pane, dir, x: e.position.x, width: this.widthOf(pane) };
        cx.notify();
      })
      .child(div().w(this.drag?.pane === pane ? 2 : 1).h_full().bg(this.drag?.pane === pane ? t.accent : t.border));
  }

  // A resolved thread is folded until opened (in the diff and in the preview alike).
  toggleResolved(root) {
    if (this.openResolved.has(root)) this.openResolved.delete(root); else this.openResolved.add(root);
    this.rebuild();
  }

  // The shown file's head lines, read once, for the lines its diff leaves out (expand.js). A file that
  // can't be read (no clone and GitHub refusing, a path not in the commit) keeps its headers as they are.
  readFull(cx) {
    const file = this.current(), pr = this.picked;
    if (!file || !pr || "full" in file || !expandable(file) || checking()) return;
    file.full = null;
    cx.spawn(async (cx) => {
      try { await readFull(pr, file); } catch (e) { file.full = false; file.fullError = String(e?.message ?? e); }
      if (this.current() === file) { file.colored = false; this.rebuild(); }
      cx.notify();
    });
  }

  // A press on a hunk's header (or the row after the last hunk): up to STEP more of the lines it hides.
  expandAt(row) {
    const file = this.current();
    const at = file?.rows.indexOf(row) ?? -1;
    if (at < 0 || !(row.tail ? row.below : row.above)) return;
    reveal(file, at, STEP);
    file.colored = false;
    this.rebuild();
  }

  // A press on a row of the diff. On a line: the + at its start opens the comment box for it, anywhere
  // else the name under the pointer is marked everywhere in the file (a press off any name clears it).
  // On a comment: GitHub's opens a reply, an unsent one opens for rewriting; a folded resolved thread opens.
  pressRow(i) {
    const row = this.rows[i];
    if (!row) return;
    if (this.deleteArmed != null) { this.deleteArmed = null; this.rebuild(); }
    if (row.kind === "draft") { this.startDraft(row.draft, row.index); return; }
    if (row.kind === "thread") { this.startReply(row); return; }
    if (row.kind === "resolved") { this.toggleResolved(row.root); return; }
    if (row.kind === "finding") { this.startFinding(row.finding); return; }
    if (row.kind === "finding-folded") { this.openFindings.add(row.finding.id); this.rebuild(); return; }
    if (row.kind === "@") { this.expandAt(row); return; }
    const x = this.pressX;
    if (x == null) return;
    let name = null, word = null;
    if (row.kind === "pair") {
      const half = ((this.pressW ?? 0) - 1) / 2, left = x < half, side = left ? row.left : row.right;
      const at = left ? x : x - half - 1;
      if (!side) return;
      if (at < PLUS_W) { if (side.line != null) this.plusPressed(side); return; }
      const on = left ? "l" : "r";
      this.halves = { diffAt: on, markAt: on, view: on };
      // The list says which row, not where in it: a wrapped line is tried piece by piece at that x.
      let before = 0;
      for (const piece of left ? row.l : row.r) {
        const text = [...side.text].slice(before).join("");
        word = wordAtX(text, at - HALF_X0);
        name = word?.name ?? null;
        if (name) { word.nth = placeOf(side.text, name, before + word.start); break; }
        before += piece.reduce((k, sg) => k + [...sg.text].length, 0);
      }
    } else if (["+", "-", " "].includes(row.kind)) {
      if (x < PLUS_W) { if (row.line != null) this.plusPressed(row); return; }
      word = wordAtX(row.text, x - ONE_X0);
      name = word?.name ?? null;
      if (word) word.nth = placeOf(row.text, name, word.start);
    } else return;
    this.diffAt = i;
    this.markWord = word;
    this.mark = name;
    this.markAt = name ? i : -1;
  }

  // A Go pull request: gopls reads its head commit now, in the background, so the first hover, F12 or
  // Shift+F12 on it answers at once rather than after the seconds that reading takes. Once per commit.
  // A failure here is not said: it is the question that needs gopls that says why it can't answer.
  warmGo(pr, cx) {
    const go = this.files.find((f) => !f.deleted && f.path.endsWith(".go"));
    if (!go || checking() || this.warmed.has(pr.sha)) return;
    this.warmed.add(pr.sha);
    cx.spawn(async () => { try { await warmGo(pr, go.path); } catch { /* said by the question that needs gopls */ } });
  }

  // The name under the pointer at `p` (the area's own px) in the diff (`area` "diff", `w` its width) or
  // in code column `col` ("code"), and where it is: `{ key, name, member, nth, path, line, head }`
  // (`head`: the line is as the pull request's head has it, so gopls can be asked about it), or null.
  hoverTarget(area, p, w, col) {
    const pr = this.picked;
    if (!pr) return null;
    // The character under the pointer, not the gap nearest to it (selColAt's).
    let side, i, x = p.x - HIT_W / 2, y = 0, line, head, path, text;
    if (area === "code") {
      const c = col.code;
      if (!c) return null;
      i = Math.floor(((c.rows.length <= PLAIN_MAX ? col.codePlain : col.codeScroll).offset().y + p.y) / ROW_H);
      if (!c.rows[i]) return null;
      side = "code"; path = c.path; line = i + 1; head = true; text = c.rows[i].text;
    } else {
      const at = this.rowAt(p.y), row = at && this.rows[at.i];
      if (!row) return null;
      i = at.i; y = at.y; path = this.current()?.path;
      if (row.kind === "pair") {
        const half = (w - 1) / 2, left = p.x < half, s = left ? row.left : row.right;
        if (!s) return null;
        side = left ? "l" : "r";
        if (!left) x -= half + 1;
        line = s.line; head = s.side === "RIGHT"; text = s.text;
      } else if (["+", "-", " "].includes(row.kind)) { side = "one"; line = row.line; head = row.side === "RIGHT"; text = row.text; }
      else return null;
    }
    if (!path || line == null) return null;
    const word = wordAtChar([...text], this.inCol(col ?? this.cols[this.colAt], () => this.selColAt(side, i, x, y)));
    if (!word) return null;
    const nth = placeOf(text, word.name, word.start);
    return { key: `${pr.sha}|${path}|${head ? "h" : "b"}${line}|${word.name}|${nth}`, name: word.name, member: word.member, nth, path, line, head };
  }

  // The pointer moved over the diff or a code column. A name it rests on for HOVER_MS shows its
  // definition over the code (hoverPop), as an editor's hover does; moving off the name hides it. Over
  // the card itself nothing changes, so it can be scrolled and its link pressed.
  hoverMove(area, p, w, col, cx) {
    const h = this.hover, box = h?.box;
    if (box && p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h) return;
    const at = this.drag || this.sel?.active ? null : this.hoverTarget(area, p, w, col);
    if (at && h?.key === at.key && h.area === area && h.col === col) return;
    const shown = h && h.state !== "wait";
    this.hover = at && { ...at, area, col, x: p.x, y: p.y, file: area === "code" ? col.code?.path : this.current()?.path, state: "wait" };
    const token = ++this.hoverToken;
    if (shown) cx.notify();
    if (at) cx.timer.after(HOVER_MS, (cx) => { if (this.hoverToken === token) this.loadHover(cx); });
  }

  hideHover(cx) {
    if (!this.hover) return;
    const shown = this.hover.state !== "wait";
    this.hover = null;
    this.hoverToken++;
    if (shown) cx.notify();
  }

  // What the hover shows of its name: for Go on a line of the head, what gopls says (its declaration
  // by type, doc comment and pkg.go.dev page); otherwise, or when gopls can't say, the definition the
  // search by spelling finds first, as code. Read once per name and place.
  loadHover(cx) {
    const h = this.hover, pr = this.picked;
    if (!h || !pr) return;
    if (this.hoverCache.has(h.key)) { h.data = this.hoverCache.get(h.key); h.state = h.data ? "done" : "none"; cx.notify(); return; }
    h.state = "loading";
    cx.notify();
    const block = async () => {
      const b = await definitionBlock(pr, h.name, h.path, { member: h.member });
      return b && { code: b.code, lang: languageOf(b.path), doc: "", link: null, path: b.path, line: b.line };
    };
    cx.spawn(async (cx) => {
      let data;
      try {
        if (h.head && /\.go$/.test(h.path)) {
          let g;
          try { g = await goplsHover(pr, h.name, h.path, h.line, h.nth); } catch { g = undefined; }
          data = g === undefined ? await block() : g && { ...g, lang: "go", path: null, line: null };
        } else data = await block();
        if (this.hoverCache.size > 300) this.hoverCache.delete(this.hoverCache.keys().next().value);
        this.hoverCache.set(h.key, data);
      } catch (err) {
        data = { error: String(err?.message ?? err) };
      }
      if (this.hover !== h) return;
      h.data = data;
      h.state = data ? "done" : "none";
      cx.notify();
    });
  }

  // The hover's card in `area` (`col` for a code column), `W` × `H` px: under the name, or over it in the
  // lower part and where there is no room under it. The declaration in the code's colors, its long lines wrapped, then its
  // doc comment and where it is (a press opens it), or its page on pkg.go.dev. Null when there is none to show here.
  hoverPop(t, area, col, W, H) {
    const h = this.hover;
    if (!h || h.area !== area || h.col !== col || h.state === "wait" || h.state === "none" || !W || !H) return null;
    if (h.file !== (area === "code" ? col.code?.path : this.current()?.path)) return null;
    const d = h.data, w = Math.min(HOVER_W, W - 16);
    const under = H - h.y - 28, below = h.y < H * 0.55 && under >= 80;
    const x = Math.max(8, Math.min(h.x - 24, W - w - 8));
    const room = Math.max(80, below ? under : h.y - 14);
    const color = segColors(t);
    let state = null;
    const code = (d?.code ?? "").split("\n").filter((_l, k, all) => d?.code && (k < all.length - 1 || all[k].trim())).flatMap((l) => {
      const r = highlightLine(l, d.lang, state);
      state = r.state;
      // (22: the card's edges and the space inside them.)
      return wrapSegs(l, r.segs, w - 22).map((segs) => h_flex().h(17).flex_none().whitespace_nowrap().children(segs.map((sg) => div().flex_none().when(Boolean(sg.kind), (e) => e.text_color(color[sg.kind])).child(sg.text))));
    });
    const foot = d?.path ? [`${d.path}:${d.line}`, L(`クリックでコードを開く（${keyOf("back") ?? "⌃-"} で戻る）`, `Click to open the code (${keyOf("back") ?? "⌃-"} comes back)`), (cx) => this.inCol(col ?? this.cols[this.colAt], () => { this.back.push(this.place()); this.forward = []; this.openCode(d.path, cx, { line: d.line, name: h.name }); })]
      : d?.link ? [d.link.replace(/^https:\/\//, "").replace(/@[^/#]+/, ""), L("pkg.go.dev で開く", "Open on pkg.go.dev"), () => exec("open", [d.link])] : null;
    return v_flex().id(`hover-${area}`).absolute().left(x).when(below, (e) => e.top(h.y + 16)).when(!below, (e) => e.bottom(H - h.y + 6))
      .max_w(w).max_h(room).bg(t.popover).border(1).border_color(t.border).rounded(R.md).shadow_md().overflow_hidden()
      .on_size_change((size) => {
        const sh = unzoom(size.height);
        if (this.hover === h) h.box = { x, y: below ? h.y + 16 : h.y - 6 - sh, w: unzoom(size.width), h: sh };
      })
      // The card keeps the pointer's presses and wheel to itself: the code under it neither selects nor scrolls.
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_move((_e, cx) => cx.stop_propagation())
      .on_scroll_wheel((_e, cx) => cx.stop_propagation())
      .child(v_flex().id(`hover-${area}-body`).flex_1().min_h(0).overflow_y_scrollbar().px(10).py(8).gap(8)
        .when(h.state === "loading", (e) => e.child(div().text_size(12).text_color(t.dim).child(L(`「${h.name}」の定義を読んでいます…`, `Reading where ${h.name} is defined…`))))
        .when(Boolean(d?.error), (e) => e.child(div().text_size(12).text_color(t.dim).child(d.error)))
        .when(code.length > 0, (e) => e.child(v_flex().flex_none().font_family(settings().font_family ?? "JetBrains Mono").text_size(12).text_color(t.foreground).children(code)))
        .when(Boolean(d?.doc), (e) => e.child(div().flex_none().text_size(12).text_color(t.muted).child(TextView.markdown(`hover-doc-${area}`, d.doc).on_link_click((url) => exec("open", [url]))))))
      // Where it doesn't fit, its end shows: the file and the line.
      .when(Boolean(foot), (e) => e.child(div().id(`hover-${area}-foot`).flex_none().px(10).py(5).border_t(1).border_color(t.border).text_size(11).text_color(t.accent)
        .overflow_hidden().whitespace_nowrap().text_ellipsis_start().cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(foot[1])
        .on_click((_e, cx) => { cx.stop_propagation(); const go = foot[2]; this.hideHover(cx); go(cx); cx.notify(); }).child(foot[0])));
  }

  // The box a line comment is written in: at the foot of the diff, so the diff stays in view. Its rows wrap where it is
  // narrow (a pane open beside the review), and it grows by what they take: the editor keeps a few lines.
  composer(t, foot = false) {
    const c = this.compose;
    const several = L("+ をドラッグするか、Shift を押しながら別の行の + を押すと、複数行へのコメントになります。", "Drag a + across lines, or Shift-click another line's +, to comment on several lines.");
    const button = (id, label, strong, onClick) => div().id(id).flex_none().px(12).h(24).flex().items_center().rounded(R.sm).text_size(12)
      .bg(strong ? t.solid : t.surface).text_color(strong ? t.solid_foreground : t.muted).border(1).border_color(t.border).cursor_pointer().hover((s) => s.opacity(0.85)).on_click(onClick).child(label);
    const tagOf = () => LABEL.exec(this.editor.value())?.[1] ?? null;
    return v_flex().min_h(186).flex_none().px(12).py(8).gap(6).border_t(1).border_color(t.accent).bg(t.surface)
      .when(Boolean(this.composeNote), (el) => el.child(div().flex_none().text_size(11).text_color(t.blocked).child(this.composeNote)))
      .when(!this.composeNote && !c.reply && !c.edit && c.index == null && this.view !== "preview", (el) => el.child(div().flex_none().text_size(11).text_color(t.dim)
        // Under the panes, a line of it: the rest when hovered, and the height for what is commented on.
        .when(foot, (e) => e.truncate().tooltip(several)).child(several)))
      .child(h_flex().gap(6).items_center().flex_wrap().text_size(11)
        .child(div().min_w(0).mr(14).text_color(t.muted).child(`${c.reply ? L(`${c.to ?? ""} への返信・`, `Reply to ${c.to ?? ""} · `) : c.edit ? L("コメントを編集・", "Editing your comment · ") : ""}${c.path.split("/").pop()}:${c.startLine != null ? `${c.startLine}–${c.line}` : c.line}${c.side === "LEFT" ? L("（削除側）", " (removed side)") : ""}`))
        .child(h_flex().min_w(0).gap(6).flex_wrap().children(TAGS.map((tag) => {
          const on = tagOf() === tag.id;
          return h_flex().id(`tag-${tag.id}`).flex_none().pl(6).pr(8).h(20).gap(6).items_center().rounded(4)
            .bg(on ? tag.color + "40" : t.background).border(1).border_color(on ? tag.color : t.border)
            .text_color(on ? t.foreground : t.muted).cursor_pointer().hover((s) => s.bg(tag.color + "26"))
            .tooltip(on ? L("このラベルを外す", "Remove this label") : L(`先頭に ${tag.id} のバッジを付ける`, `Start with a ${tag.id} badge`))
            .on_click((_e, cx) => {
              // One label at a time: pressing another replaces it, pressing the same one removes it.
              const body = this.editor.value().replace(LABEL, "");
              this.editor.set_value(on ? body : `${tag.badge} ${body}`);
              cx.notify();
            })
            .child(div().size(8).flex_none().rounded(4).bg(tag.color))
            .child(tag.id);
        }))))
      .child(div().id("composer-box").flex_1().flex_basis(64).min_h(64).rounded(R.sm).border(1).border_color(t.input).bg(t.background).overflow_hidden()
        .on_mouse_down("left", stop).child(Editor.new(this.editor).size_full()))
      .child(h_flex().gap(6).items_center().flex_wrap()
        .child(div().flex_1().flex_basis(140).min_w(0).truncate().text_size(11).text_color(t.dim).child(c.edit
          ? L("GitHub にあるこのコメントを、書いた文に置き換えます（GitHub に編集履歴が残ります）。", "Replaces this comment on GitHub with what is written here (GitHub keeps the edit history).")
          : c.reply
          ? L("「返信だけ送る」で、この返信をレビューとは別にすぐ送ります。保存すると下書きになり、レビューと一緒に送ります。", "“Send reply now” posts this reply on its own, outside the review. Saving keeps it as a draft sent with the review.")
          : L("この Mac に下書きとして保存します。「レビューを送信」するまで GitHub には出ません。", "Saved as a draft on this Mac. Nothing reaches GitHub until you submit the review.")))
        .child(h_flex().min_w(0).ml_auto().gap(6).flex_wrap().justify_end()
          .when(c.index != null, (el) => el.child(button("draft-drop", L("削除", "Delete"), false, (_e, cx) => { this.dropDraft(c.index); cx.notify(); })))
          // What is written now, saved or not.
          .when(c.index != null, (el) => el.child(button("draft-copy", L("コピー", "Copy"), false, (_e, cx) => { const d = this.draftsOf()[c.index]; if (d) this.copyDrafts([{ ...d, body: this.editor.value() }], cx); })))
          .when(Boolean(c.finding), (el) => el.child(button("finding-copy", L("下調べをコピー", "Copy the finding"), false, (_e, cx) => { const f = this.research?.findings.find((x) => x.id === c.finding); if (f) this.copyFindings([f], cx); })))
          .when(Boolean(c.finding), (el) => el.child(button("finding-dismiss", L("対応不要", "Dismiss"), false, (_e, cx) => { this.dismissFinding(c.finding); this.compose = null; this.rebuild(); cx.notify(); })))
          .child(button("draft-cancel", L("キャンセル", "Cancel"), false, (_e, cx) => { this.compose = null; cx.notify(); }))
          // (As wide before its first press as after it: Cancel is never where the second one sends.)
          .when(Boolean(c.reply), (el) => el.child(button("reply-send",
            this.replying ? L("送信中…", "Sending…") : this.replyArmed === c ? L("もう一度押すと送信", "Press again to send") : L("返信だけ送る", "Send reply now"),
            this.replyArmed === c, (_e, cx) => this.sendReply(cx)).w(136).justify_center()))
          .child(button("draft-save", c.edit ? (this.editing ? L("保存中…", "Saving…") : L("GitHub に保存（⌘Enter）", "Save on GitHub (⌘Enter)")) : L("保存（⌘Enter）", "Save (⌘Enter)"), true, (_e, cx) => this.saveDraft(cx)))));
  }

  // The description in parts (bodyParts) with its uploaded pictures (`pics`: `{ url, parts, files }`, files
  // by address: `{ src, w, h }` or `{ error }`), read one by one with the login: GitHub shows them only to
  // those signed in.
  loadPics(pr, body, cx) {
    const parts = bodyParts(shownText(body, 12000));
    const pics = this.pics = { url: pr.url, parts, files: {} };
    const urls = [...new Set(parts.flatMap((p) => p.kind === "pics" ? p.pics : p.kind === "table" ? [...p.head, ...p.rows.flat()].flatMap((c) => c.pics) : []).map((p) => p.url))];
    if (!urls.length || checking()) return;
    const read = imagesOf(pr);
    cx.spawn(async (cx) => {
      for (const url of urls) {
        try { pics.files[url] = await read(url); } catch (e) { pics.files[url] = { error: String(e?.message ?? e) }; }
        if (this.pics !== pics) return;
        cx.notify();
      }
    });
  }

  // The description as GitHub shows it, its uploaded pictures in place: the tables with pictures drawn
  // here (Markdown can't show a picture that needs the login), each picture as wide as its room
  // allows and at most PIC_MAX_H tall; a press opens it in the system's viewer.
  bodyView(t, pr, text) {
    const pics = this.pics?.url === pr.url ? this.pics : { parts: [{ kind: "text", text }], files: {} };
    const room = Math.max(120, (this.infoW ?? 400) - 24);
    const md = (id, s) => div().min_w(0).text_color(t.foreground).child(TextView.markdown(id, s));
    const picture = (id, p, w) => {
      const f = pics.files[p.url];
      if (!f?.src) return div().text_size(11).text_color(f?.error ? t.blocked : t.dim).child(f?.error ? L(`${p.alt || "画像"} を読めませんでした: ${f.error}`, `Could not read ${p.alt || "the picture"}: ${f.error}`) : L("画像を読み込み中…", "Loading the picture…"));
      const s = Math.min(1, w / f.w, PIC_MAX_H / f.h);
      return div().id(id).flex_none().w(f.w * s).h(f.h * s).rounded(R.sm).border(1).border_color(t.border).cursor_pointer()
        .tooltip([p.alt, L(`${f.w}×${f.h}・押すとプレビューで開く`, `${f.w}×${f.h} · Press to open in the viewer`)].filter(Boolean).join("\n"))
        .on_click(() => exec("open", [`${appHome()}/${f.src}`]))
        .child(image(f.src).size_full());
    };
    const cellView = (id, c, w, head) => v_flex().gap(6).min_w(0)
      .when(Boolean(c.text), (el) => el.child(md(`${id}-md`, c.text).when(head, (e) => e.font_bold())))
      .children(c.pics.map((p, k) => picture(`${id}-p${k}`, p, w)));
    return v_flex().gap(10).children(pics.parts.map((part, i) => {
      const id = `body-${pr.url}-${i}`;
      if (part.kind === "text") return md(id, part.text);
      if (part.kind === "pics") return v_flex().gap(8).children(part.pics.map((p, k) => picture(`${id}-${k}`, p, room)));
      // Columns with pictures get twice the room of those with text alone.
      const n = Math.max(part.head.length, ...part.rows.map((r) => r.length));
      const weight = [...Array(n)].map((_, c) => (part.rows.some((r) => r[c]?.pics.length) ? 2 : 1));
      const unit = (room - 16 * n) / weight.reduce((a, b) => a + b, 0);
      const row = (cells, k, head) => h_flex().items_start().border_t(k ? 1 : 0).border_color(t.border).when(head, (el) => el.bg(t.raised))
        .children([...Array(n)].map((_, c) => div().flex_none().w(unit * weight[c] + 16).p(8).border_l(c ? 1 : 0).border_color(t.border)
          .child(cellView(`${id}-${k}-${c}`, cells[c] ?? { text: "", pics: [] }, unit * weight[c], head))));
      return v_flex().flex_none().rounded(R.sm).border(1).border_color(t.border)
        .child(row(part.head, 0, true))
        .children(part.rows.map((r, k) => row(r, k + 1, false)));
    }));
  }

  section(t, id, title, count, body) {
    const open = Boolean(this.open[id]);
    return v_flex().flex_none().border_b(1).border_color(t.border)
      .child(h_flex().id(`sec-${id}`).h(30).flex_none().px(12).gap(8).items_center().text_size(12).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.open[id] = !open; cx.notify(); })
        .child(ico(open ? "chevron-down" : "chevron-right", 12, t.dim))
        .child(div().font_medium().text_color(t.foreground).child(title))
        .when(count != null, (el) => el.child(div().text_color(t.dim).child(String(count)))))
      .when(open, (el) => el.child(v_flex().px(12).pb(12).gap(6).text_size(12).child(body())));
  }

  info(t) {
    const pr = this.picked, d = this.detail;
    if (!d) return div().p(16).text_size(12).text_color(t.dim).child(L("読み込み中…", "Loading…"));
    const entry = (i, who, what, text, color) => v_flex().flex_none().gap(2)
      .child(h_flex().gap(6).items_center().text_size(11).children(this.avatarsIn([{ user: who }]).map((p) => avatar(p, 16))).child(div().font_bold().text_color(t.foreground).child(who)).when(Boolean(what), (el) => el.child(div().text_color(color ?? t.muted).child(what))))
      .when(Boolean(text), (el) => el.child(div().text_color(t.foreground).child(TextView.markdown(`md-${pr.url}-${i}`, shownText(text, 4000)))));
    const outdated = d.threads.filter((c) => c.outdated).length;
    return v_flex().id("info-scroll").flex_1().min_h(0).overflow_y_scrollbar()
      .on_size_change((size, cx) => { const w = size.width / (settings().zoom ?? 1); if (Math.abs((this.infoW ?? 0) - w) >= 1) { this.infoW = w; cx.notify(); } })
      .child(this.section(t, "people", L("担当とラベル", "Assignees and labels"), null, () => v_flex().gap(4).text_color(t.muted)
        .child(div().child(`${L("担当", "Assignees")}: ${pr.assignees.join(", ") || L("なし", "none")}`))
        .child(h_flex().gap(6).flex_wrap().child(div().child(`${L("ラベル", "Labels")}:`)).children(pr.labels.length ? pr.labels.map((l) => div().px(6).rounded(8).bg(l.color + "40").text_color(t.foreground).child(l.name)) : [div().child(L("なし", "none"))]))))
      .child(this.section(t, "body", L("本文", "Description"), null, () => shownText(d.body, 12000) ? this.bodyView(t, pr, shownText(d.body, 12000)) : div().text_color(t.dim).child(L("本文はありません。", "No description."))))
      .child(this.section(t, "commits", L("コミット", "Commits"), d.commits.length, () => v_flex().gap(4).children(d.commits.map((c, i) => h_flex().id(`commit-${i}`).gap(8).rounded(R.sm).cursor_pointer().hover((s) => s.bg(t.hover)).when(this.part?.commit?.oid === c.oid, (el) => el.bg(t.selected))
        .tooltip(L("このコミットの差分だけを見る", "See this commit's changes only")).on_click((_e, cx) => { this.showPart({ commit: c }, cx); cx.notify(); })
        .child(div().flex_none().font_family(settings().font_family ?? "JetBrains Mono").text_size(11).text_color(t.dim).child(c.oid.slice(0, 7)))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(c.title))))))
      .child(this.section(t, "reviews", L("レビュー", "Reviews"), d.reviews.length, () => v_flex().gap(8)
        .children(d.reviews.map((r, i) => entry(`r${i}`, r.user, r.state.toLowerCase().replace("_", " "), r.body, r.state === "APPROVED" ? t.ansi2 : r.state === "CHANGES_REQUESTED" ? t.ansi1 : t.muted)))
        .when(outdated > 0, (el) => el.child(div().text_size(11).text_color(t.dim).child(L(`古い行に付いたコメントが ${outdated} 件あります（各ファイルの差分とプレビューの最後に出ます）。`, `${outdated} comment(s) on outdated lines (at the end of each file's diff and preview).`))))
        .when(d.reviews.length === 0, (el) => el.child(div().text_color(t.dim).child(L("まだレビューはありません。", "No reviews yet."))))))
      .child(this.section(t, "talk", L("会話", "Conversation"), d.comments.length, () => v_flex().gap(8)
        .children(d.comments.map((c, i) => entry(`t${i}`, c.user, ago(c.at), c.body)))
        .when(d.comments.length === 0, (el) => el.child(div().text_color(t.dim).child(L("会話はありません。", "No conversation."))))))
      .child(this.section(t, "checks", L("チェック", "Checks"), d.checks.length, () => v_flex().gap(4).children(d.checks.map((c) => {
        const bad = /FAIL|ERROR|CANCEL|TIMED_OUT/.test(c.state), ok = /SUCCESS|NEUTRAL|SKIPPED/.test(c.state);
        return h_flex().gap(8)
          .child(ico(bad ? "x" : ok ? "check" : "circle-dot", 12, bad ? t.ansi1 : ok ? t.ansi2 : t.ansi3))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(c.name))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(c.state.toLowerCase()));
      }))));
  }

  // Drafts in the side pane: each copied, or deleted.
  draftList(t, drafts, id = "left", title = L(`下書き ${drafts.length} 件`, `${drafts.length} draft${drafts.length === 1 ? "" : "s"}`)) {
    return v_flex().flex_none().gap(8)
      .child(h_flex().flex_none().items_center()
        .child(div().flex_1().min_w(0).text_size(11).text_color(t.dim).child(title))
        .child(div().id(`drafts-copy-${id}`).flex_none().px(8).h(20).flex().items_center().rounded(4).border(1).border_color(t.border).text_size(11).text_color(t.muted)
          .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(L("下書きを全部、ファイルと行つきでコピー", "Copy every draft, with its file and line"))
          .on_click((_e, cx) => this.copyDrafts(drafts, cx)).child(L("全部コピー", "Copy all"))))
      .child(v_flex().id(`send-drafts-${id}`).min_h(53).max_h(180).gap(4).overflow_y_scrollbar()
        .children(drafts.map((d, i) => h_flex().id(`sd-${id}-${i}`).flex_none().gap(6).px(8).py(6).rounded(8).bg(t.surface).border(1).border_color(t.border)
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(div().text_size(11).text_color(this.anchored(d) || d.handed ? t.dim : t.blocked).truncate().child(`${d.path.split("/").pop()}${d.line != null ? `:${d.line}` : ""}${d.reply ? L(`・${d.to ?? ""} への返信`, ` · reply to ${d.to ?? ""}`) : ""}`))
            .child(div().truncate().text_color(t.foreground).child(d.body.split("\n")[0])))
          .child(div().id(`sdc-${id}-${i}`).w(18).h(18).flex_none().flex().items_center().justify_center().rounded(4).text_color(t.dim).cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(L("この下書きを、ファイルと行つきでコピー", "Copy this draft, with its file and line")).on_click((_e, cx) => this.copyDrafts([d], cx)).child(ico("copy", 12, t.dim)))
          .child(div().id(`sdx-${id}-${i}`).w(18).h(18).flex_none().flex().items_center().justify_center().rounded(4).text_color(t.dim).cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(L("この下書きを消す", "Delete this draft")).on_click((_e, cx) => { this.dropDraft(this.draftsOf().indexOf(d)); cx.notify(); }).child(ico("x", 12, t.dim))))));
  }

  sendPane(t) {
    const pr = this.picked;
    const drafts = this.draftsOf();
    const lost = drafts.filter((d) => !this.anchored(d)).length;
    // Pressed once, a button says (`again`) what the second press does, in the half it has: the other one's place never becomes its own.
    const button = (id, label, event, color, again) => div().id(id).flex_1().min_w(0).h(30).flex().items_center().justify_center().rounded(R.sm).text_size(12)
      .bg(this.confirm === event ? color : t.surface).text_color(this.confirm === event ? t.background : t.foreground).border(1).border_color(color)
      .cursor_pointer().hover((s) => s.opacity(0.85)).on_click((_e, cx) => this.send(event, cx))
      .child(this.sending && this.confirm === event ? L("送信中…", "Sending…") : this.confirm === event ? again : label);
    return v_flex().id("send-scroll").flex_1().min_h(0).p(12).gap(8).overflow_y_scroll().text_size(12)
      .child(div().flex_none().text_color(t.muted).child(L(`${pr.repoName} #${pr.number} に、行コメント ${drafts.filter((d) => !d.reply).length} 件と返信 ${drafts.filter((d) => d.reply).length} 件を、1 回のレビューとして送ります。`, `Sends ${drafts.filter((d) => !d.reply).length} line comments and ${drafts.filter((d) => d.reply).length} replies to ${pr.repoName} #${pr.number} as one review.`)))
      .when(lost > 0, (el) => el.child(div().flex_none().text_color(t.blocked).child(L(`行に貼り直せなかったコメントが ${lost} 件あります。本文の末尾にまとめて載せます。`, `${lost} comment(s) no longer fit a line; they go at the end of the summary.`))))
      .when(drafts.length > 0, (el) => el.child(this.draftList(t, drafts)))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(L("レビューの本文（Approve だけなら空でもかまいません）", "Summary (may be empty to only approve)")))
      .child(div().id("review-body").flex_1().min_h(80).rounded(R.sm).border(1).border_color(t.input).bg(t.background).overflow_hidden()
        .on_mouse_down("left", stop).child(Editor.new(this.reviewBody).size_full()))
      .when(Boolean(this.sendError), (el) => el.child(div().flex_none().px(8).py(6).rounded(8).bg(t.blocked + "1f").text_color(t.foreground).child(this.sendError)))
      .child(h_flex().flex_none().gap(8)
        .child(button("send-comment", L("コメントとして送る", "Comment"), "COMMENT", t.accent, L("もう一度押すと送信", "Again to comment")))
        .child(button("send-approve", "Approve", "APPROVE", t.ansi2, L("もう一度押すと承認", "Again to approve"))))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(L("送ったレビューは相手に通知され、取り消せません。", "A submitted review notifies people and can't be taken back.")));
  }

  // The widest `pane` can be: the files beside the diff and the side pane beside both, the diff keeping DIFF_MIN; the list
  // beside them all, which keep the least a side pane needs (it can go under the diff).
  widest(pane) {
    const room = Math.floor((this.panesW ?? Infinity) - GRIP_W - DIFF_MIN);
    const most = { files: room, side: room - (this.files.length > 0 ? this.widths.files + GRIP_W : 0), list: Math.floor((this.rootW ?? Infinity) - GRIP_W - PANES.side.min) };
    return Math.min(PANES[pane].max, most[pane]);
  }

  // The width `pane` is drawn at: the one it was given, as far as there is room. (The width given stays as it is, for when there is.)
  widthOf(pane) { return Math.max(PANES[pane].min, Math.min(this.widths[pane], this.widest(pane))); }

  // Whether the files go over the diff, and the side pane under it, not beside it: another pane open next to the review
  // (a thread, an agent) can leave the diff no room there, and cut the side pane off at the right.
  filesOver() { return this.files.length > 0 && this.widths.files > this.widest("files"); }
  sideUnder() { return Boolean(this.side) && this.widths.side > this.widest("side"); }

  // The side pane: the pull request's details, merging it, or sending the review.
  sidePane(t, under) {
    return v_flex().min_h(0).bg(t.chrome)
      .when(!under, (el) => el.w(this.widths.side).flex_none()).when(under, (el) => el.flex_1().border_t(1).border_color(t.border))
      .child(h_flex().h(28).flex_none().px(12).items_center().text_size(11).font_medium().text_color(t.dim).border_b(1).border_color(t.border)
        .child(div().flex_1().child(this.side === "info" ? L("PR の情報", "Details") : this.side === "merge" ? L("マージ", "Merge") : this.picked?.local ? L("エージェントに渡す", "Hand to an agent") : L("レビューを送信", "Submit review")))
        .child(div().id("side-close").w(18).h(18).flex().items_center().justify_center().rounded(4).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.side = null; this.confirm = null; cx.notify(); }).child(ico("x", 12, t.dim))))
      .child(this.side === "info" ? this.info(t) : this.side === "merge" ? mergePane(this, t) : this.picked.local ? handoffPane(this, t) : this.sendPane(t));
  }

  center(t) {
    const pr = this.picked, over = this.filesOver(), under = this.sideUnder();
    // The comment box (the diff's and the preview's). Where the panes stand one over another it goes under them, over the
    // side pane, as wide as the screen's middle; while it is there they take most of the height that is left.
    const box = Boolean(this.compose) && this.view !== "code" && this.view !== "tests", foot = box && (over || under);
    // The panes' part of the height, to one for the side pane under them. With the files over the diff they are two of the
    // three that stand there; sending still gets its half, for its buttons to be in sight. Under a comment
    // being written there may not be 400 for the two: then the side pane shrinks first, to its heading. (Not one opened
    // since the comment was begun: it shows what it was opened for.)
    const part = foot ? 3 : over && this.side === "info" ? 2 : 1;
    if (this.side !== this.sideWas) { this.sideWas = this.side; this.sideOn = this.compose; }
    const yields = foot && this.sideOn !== this.compose;
    // Merging one pull request has what its few lines take, about half at most.
    const few = under && !foot && this.side === "merge" && !this.mergeError && (this.mergeOf?.facts?.set.length ?? 1) < 2;
    const zoomed = zoomOver(this) === "panes";
    // Under the files, what is shown starts from its bars and some five lines, and the files have what that leaves them.
    const shown = (el) => el.when(over, (e) => e.flex_basis(240));
    if (!pr) return v_flex().flex_1().min_w(0).h_full().bg(t.background).child(div().p(20).text_size(12).text_color(t.dim).child(L("左の一覧から PR を選ぶと、差分がここに出ます。", "Pick a pull request in the list on the left to see its diff here.")));
    if (this.view === "diff") drawnAt(this, this.diffScroll.offset().y);
    return v_flex().flex_1().min_w(0).h_full().min_h(0).bg(t.background)
      .child(this.head(t))
      .when(Boolean(this.note || this.detailNote), (e) => e.child(div().px(16).py(6).flex_none().text_size(12).text_color(t.blocked).child([this.detailNote, this.note].filter(Boolean).join("\n"))))
      .when(Boolean(pr.latest) && pr.latest !== pr.sha && !this.diffBusy, (e) => e.child(h_flex().flex_none().px(16).py(6).gap(8).items_center().text_size(12).text_color(t.muted)
        .child(div().min_w(0).truncate().child(pr.local ? L("このフォルダは、開いたあとに変わっています。表示しているのは変わる前の差分です。", "This folder changed after you opened it. The diff shown is the one before.") : L("この PR は、開いたあとに更新されています。表示しているのは更新前の差分です。", "This pull request was updated after you opened it. The diff shown is the one before.")))
        .child(div().id("pr-again").flex_none().h(22).px(8).flex().items_center().rounded(R.sm).border(1).border_color(t.border).text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { const at = this.current()?.path; if (pr.local) this.openFolder(pr.dir, cx, at); else this.pick({ ...pr, sha: pr.latest }, cx, at); }).child(L("読み直す", "Load it")))))
      .when(Boolean(this.part), (e) => e.child(this.partBar(t)))
      // A plain row: its panes fill its height (h_flex would centre them and let the diff collapse).
      .child(div().id("pr-panes").flex().flex_1().flex_grow(part).when(yields || few, (e) => e.flex_basis(few ? 220 : 300)).min_h(0).when(!over, (e) => e.flex_row()).when(over, (e) => e.flex_col())
        .on_size_change((size, cx) => {
          const was = this.filesMin ?? FILES_MIN;
          // (In a low window the third that the files have at most is less than that.)
          this.panesW = unzoom(size.width); this.filesMin = Math.min(FILES_MIN, unzoom(size.height) * 0.3);
          if (this.filesMin !== was || this.filesOver() !== over || this.sideUnder() !== under) cx.notify();
        })
        .when(this.files.length > 0, (e) => e.child(this.filesPane(t, over).when(zoomed, (el) => el.invisible())))
        .when(this.files.length > 0 && !over, (e) => e.child(this.grip(t, "files", 1)))
        .when(this.view === "code", (e) => e.child(shown(this.codePane(t))))
        // The tests as cases (one test file's under its bar), in a column of their own: drawn where the
        // diff's list was, the swap back to the diff could not be drawn.
        .when(this.view === "tests", (e) => e.child(shown(v_flex().id("tests-col").flex_1().min_w(0).min_h(0))
          .when(this.tests?.scope === "file" && Boolean(this.current()), (el) => el.child(this.fileBar(t)))
          .child(testsPane(this, t))))
        .when(this.view !== "code" && this.view !== "tests", (e) => e.child(shown(v_flex().flex_1().min_w(0).min_h(0)).when(zoomed, (el) => el.invisible())
          .when(Boolean(this.current()), (el) => el.child(this.fileBar(t)))
          .when(this.findOpen && Boolean(this.current()), (el) => el.child(this.findBar(t)))
          .when(this.view === "preview", (el) => el.child(previewPane(this, t)))
          .when(this.view !== "preview", (el) => el.child(div().id("pr-diff-pane").flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(12)
            .on_size_change((size, cx) => {
              // The size comes in the window's pixels; the wrapping widths are the layout's (zoom 1).
              const w = unzoom(size.width), was = this.paneH, boxed = this.boxed;
              this.paneH = unzoom(size.height);
              this.boxed = Boolean(this.compose);
              if (Math.abs((this.paneW ?? 0) - w) < 8) { if (this.keepPlace(was, boxed !== this.boxed)) cx.notify(); return; }
              this.paneW = w;
              this.relayout(was);
              cx.notify();
            })
            // Pinned to the pane's edges: a percentage height has nothing definite to measure here.
            .child(div().id("pr-diff-x").absolute().inset_0().overflow_x_scrollbar()
              .child(div().id("pr-diff-content").w_full().min_w(this.width).h_full()
                // The list's rows take no handlers, so the pane finds the row under the pointer itself
                // (rowAt). A press on a + starts a drag (letting go on another line makes the comment
                // span them); a press on the text starts selecting it.
                .on_mouse_down("left", (e, cx) => {
                  const p = localOf(e);
                  this.hideHover(cx);
                  // A drag or a selection that ended off the row it began on left no click to clear these.
                  this.dragged = false; this.selDone = false;
                  this.pressX = p?.x ?? null; this.pressW = unzoom(e.bounds?.width) ?? null; this.pressShift = Boolean(e.modifiers?.shift);
                  const at = p ? this.rowAt(p.y) : null;
                  this.pressY = at?.y ?? null;
                  const row = at ? this.rows[at.i] : null;
                  if (!row || !["pair", "+", "-", " "].includes(row.kind)) { if (this.sel) { this.sel = null; cx.notify(); } return; }
                  const half = ((this.pressW ?? 0) - 1) / 2;
                  const side = row.kind === "pair" ? (p.x < half ? "l" : "r") : "one";
                  const x = side === "r" ? p.x - half - 1 : p.x;
                  if (x < PLUS_W) { if (this.sideOf(at.i, side)?.line != null) this.drag = { from: at.i, to: at.i, side }; return; }
                  this.startSel(side, at.i, x, at.y);
                  cx.notify();
                })
                // The row under the pointer shows its +, and is where a drag from a + or a selection
                // has got to (on the side it began). Over the start of the lines, each move of a few
                // pixels redraws the list so the + under the pointer shows; elsewhere only a new row does.
                .on_mouse_move((e, cx) => {
                  const p = localOf(e);
                  if (!p) return;
                  const half = ((unzoom(e.bounds?.width) ?? 0) - 1) / 2;
                  const at = this.rowAt(p.y), i = at?.i ?? null;
                  let moved = false;
                  if (i !== this.hoverRow) { this.hoverRow = i; if (this.drag && i != null) this.drag.to = i; moved = true; }
                  const s = this.sel;
                  if (s?.active && at && this.moveSel(at.i, s.side === "r" ? p.x - half - 1 : s.side === "l" ? Math.min(p.x, half) : p.x, at.y)) moved = true;
                  const x = this.split && this.twoFit(this.current()) ? (p.x < half ? p.x : p.x - half - 1) : p.x;
                  const key = x < PLUS_W ? `${p.x < half ? "l" : "r"}${Math.floor(p.y / 6)}` : null;
                  if (key !== this.hoverKey) { this.hoverKey = key; moved = true; }
                  if (moved) cx.notify();
                  this.hoverMove("diff", p, unzoom(e.bounds?.width) ?? 0, null, cx);
                })
                .on_hover((on, cx) => { if (!on) this.hideHover(cx); if (!on && this.hoverRow != null) { this.hoverRow = null; cx.notify(); } })
                .on_scroll_wheel((_e, cx) => { wheeledAt(this, this.diffScroll.offset().y); this.hideHover(cx); })
                // A drag that started on a + ends wherever the button is let go; so does a selection.
                .on_mouse_up("left", (_e, cx) => {
                  if (this.drag && this.drag.pane == null) { this.dragged = this.endDrag(); cx.notify(); }
                  if (this.sel?.active) { this.endSel(); cx.notify(); }
                })
                // Only the rows on screen are drawn, so a long diff draws as fast as a short one.
                .child(v_virtual_list("pr-diff", this.rows.length, this.sizes, (i) => `${pr.url}-${i}`,
                (range) => this.rows.slice(range.start, range.end).map((row, k) => this.diffRow(row, range.start + k, t)))
                .on_item_click((key, cx) => {
                  if (this.dragged) { this.dragged = false; return; }
                  if (this.selDone) { this.selDone = false; return; }
                  const i = Number(key.slice(key.lastIndexOf("-") + 1));
                  if (!this.chipPressed(i, cx)) this.pressRow(i);
                  cx.notify();
                })
                .track_scroll(this.diffScroll).size_full())))
            .child(Scrollbar.vertical("pr-diff").viewport_from_layout().absolute().inset_0())
            .children([this.hoverPop(t, "diff", null, this.paneW ?? 0, this.paneH ?? 0)].filter(Boolean))
            .when(this.diffBusy, (e) => e.child(div().absolute().top(10).left(14).text_color(t.dim).child(L("差分を読み込み中…", "Loading the diff…"))))
            .when(!this.diffBusy && this.rows.length === 0 && !this.note, (e) => e.child(div().absolute().top(10).left(14).text_color(t.dim).child(L("この PR には表示できる差分がありません。", "This pull request has no diff to show."))))))
          .when(box && !foot, (e) => e.child(this.composer(t)))))
        .when(Boolean(this.side) && !under, (e) => e.child(this.grip(t, "side", -1)).child(this.sidePane(t, false)))
        .when(zoomed, (e) => e.child(zoomView(this, t))))
      .when(foot, (e) => e.child(this.composer(t, true)))
      .when(under, (e) => e.child(this.sidePane(t, true).when(few, (el) => el.flex_initial()).when(yields, (el) => el.flex_basis(100).min_h(28).flex_shrink(1000))));
  }

  // ---- the bar over the agent's session -----------------------------------

  chatHead(t) {
    const tabs = spaces().flatMap((sp) => sp.tabs.map((x) => ({ ...x, shown: sp.active && x.active }))).filter((x) => isChatTab(x.name) || x.shown);
    return h_flex().size_full().pl(6).pr(8).gap(4).items_center().bg(t.surface).border_b(1).border_color(t.border).text_size(12)
      .child(h_flex().id("chat-tabs").flex_1().min_w(0).h_full().gap(4).items_center().overflow_x_scrollbar()
        .children(tabs.map((x) => h_flex().id(`ct-${x.id}`).h(24).px(8).gap(6).flex_none().items_center().rounded(R.sm)
          .bg(x.shown ? t.selected : t.surface).text_color(x.shown ? t.foreground : t.muted).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click(() => run("tab.select", { id: x.id }))
          .child(div().size(7).flex_none().rounded(4).when(Boolean(x.status), (el) => el.bg(t[x.status] ?? t.dim)).when(!x.status, (el) => el.border(1.5).border_color(t.dim)))
          .child(div().max_w(190).truncate().child(x.named ? x.name : `${L("ターミナル", "Terminal")} ${x.name}`))
          .when(x.shown, (el) => el.child(div().id(`ctc-${x.id}`).w(18).h(18).flex_none().flex().items_center().justify_center().rounded(4).text_size(11).text_color(t.dim)
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(L("このタブを閉じる（中のプログラムも終了します）", "Close this tab (its program ends too)"))
            .on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: x.id }); }).child(ico("x", 12, t.dim)))))))
      .child(div().id("chat-close").px(8).h(22).flex_none().flex().items_center().rounded(4).text_color(t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(L("右のペインを閉じる（タブは動いたままです。「聞く」でまた開きます）", "Close the right pane (the tab keeps running; Ask opens it again)")).on_click(() => run("layout.hide", { id: "review-chat" })).child(ico("x", 12, t.dim)));
  }

  // A drawing that fails shows why, in place of the screen: otherwise the last frame stays up as if
  // nothing had happened (a diff that never stops "loading").
  render(cx) {
    try { return this.draw(cx); } catch (e) {
      const t = theme();
      return v_flex().size_full().p(16).gap(8).bg(t.canvas).text_size(12).text_color(t.foreground)
        .child(div().font_bold().text_color(t.blocked).child(L("レビュー画面を描けませんでした", "The review screen could not be drawn")))
        .child(div().font_family(settings().font_family ?? "JetBrains Mono").child(String(e?.stack ?? e?.message ?? e).slice(0, 1200)));
    }
  }

  draw(cx) {
    const t = theme();
    if (this.role === "chat-head") return this.chatHead(t);
    keyTable = keys();
    this.openAsked(cx);
    this.readFull(cx);
    // A long file, in the diff or the code, goes on being colored after this draw (colorFile). Not at once
    // (0): the parts and the draws between them would count as one run.
    const rest = [this.current(), ...this.cols.map((c) => c.code)].find((f) => f?.colored && f.colored !== true);
    if (rest) cx.timer.after(20, (cx) => { this.colorFile(rest); cx.notify(); });
    ensurePreview(this, cx);
    ensureTests(this, cx);
    return div().id("review-root").flex().flex_row().size_full().min_h(0).bg(t.canvas).text_color(t.foreground)
      .on_size_change((size, cx) => { const was = this.widthOf("list"); this.rootW = unzoom(size.width); if (this.widthOf("list") !== was) cx.notify(); })
      // Cmd+C copies the selected text while the screen itself has the keyboard (pressing on the
      // text gives it); a key pressed in an input travels up here too, and is left to the input.
      .track_focus(this.selFocus)
      .on_key_down((e, cx) => {
        if (!this.selFocus.is_focused() || !e.modifiers?.platform || e.key !== "c" || !this.copyText()) return;
        cx.stop_propagation();
        this.copySel(cx);
        cx.notify();
      })
      // A pane being dragged follows the pointer anywhere over the screen, until the button is let go.
      .on_mouse_move((e, cx) => {
        // Only a pane's edge being dragged (a drag from a + has no pane).
        if (this.drag?.pane == null) return;
        const width = Math.round(Math.max(PANES[this.drag.pane].min, Math.min(this.widest(this.drag.pane), this.drag.width + this.drag.dir * (e.position.x - this.drag.x))));
        if (width !== this.widthOf(this.drag.pane)) { this.widths[this.drag.pane] = width; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        // A selection let go of outside the lines ends there too.
        if (this.sel?.active) { this.endSel(); cx.notify(); }
        // A drag from a + let go of outside the diff makes no comment.
        if (this.drag?.pane == null) { if (this.drag) { this.drag = null; cx.notify(); } return; }
        this.drag = null;
        save("widths", this.widths);
        cx.notify();
      })
      .child(this.listFolded ? this.rail(t) : this.list(t))
      .when(!this.listFolded, (el) => el.child(this.grip(t, "list", 1)))
      .child(this.center(t));
  }
}
