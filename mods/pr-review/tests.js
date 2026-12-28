// The tests of a pull request as a list of cases rather than lines: which cases it adds, changes
// (and what in them) and removes, and every test of the repository at its head commit. A press on a
// case goes to it: to its line in the diff when the diff has it, else to the code view.
//
// Go only for now: testcases.sh reads the cases with go/ast (testcases/main.go). The view has three
// scopes: "pr" (what the pull request changes, file by file), "all" (every test of the head commit,
// as a folder tree with a search box; needs a clone) and "file" (the test file shown, all of it).

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, v_virtual_list, Scrollbar } from "gpui-base";
import { exec, appHome, settings } from "herdr";
import { L } from "./i18n.js";
import { mergeBase } from "./github.js";
import { cloneOf, ensureCommit } from "./code.js";

const R = { sm: 4, md: 8 };
const ico = (name, size, color) => svg(`mods/pr-review/icons/${name}.svg`).size(size).flex_none().text_color(color);
const H = { file: 30, dir: 24, func: 26, case: 24, field: 20, more: 22, note: 24, section: 30, gap: 24 };
// Changed fields shown under a changed case; the rest are counted.
const FIELDS_SHOWN = 4;
// Up to this many rows the list is a plain scroll area; more (every test of a repository) a virtual list.
const PLAIN_ROWS = 600;
// The most rows the app's virtual list takes.
const MAX_ROWS = 10000;

/** A file whose cases this view reads. */
export const isGoTest = (path) => Boolean(path) && path.endsWith("_test.go");

// ---- reading ----------------------------------------------------------------------------------

// testcases.sh at commit `rev`: the clone when there is one, else GitHub (`-` for the clone).
async function readCases(dir, pr, rev, args) {
  const r = await exec("sh", [`${appHome()}/mods/pr-review/testcases.sh`, dir ?? "-", pr.repo, rev, ...args], { timeout: 180000 });
  if (r.code === 2) throw new Error(L("Go のテストを読むには go が要ります（インストールすると使えます）", "Reading Go tests needs go (install it to use this)"));
  if (r.code !== 0) throw new Error(`${L("テストを読めませんでした", "Could not read the tests")}: ${(r.stderr.trim().split("\n").pop() || `exit ${r.code}`).slice(0, 200)}`);
  return JSON.parse(r.stdout);
}

// The view's state for the pull request's head commit, made afresh for another one (in `scope`).
function stateOf(v, scope) {
  const key = `${v.picked.url}|${v.picked.sha}`;
  if (v.tests?.key !== key) { v.tests = { key, scope, pr: null, prBusy: false, prError: null, all: null, allBusy: false, allError: null, open: new Set(), shut: new Set() }; v.testsRows = null; }
  return v.tests;
}

/** Shows the view in `scope` ("pr", "all", or "file" for the test file shown). */
export function showTests(v, scope) {
  if (!v.picked) return;
  const s = stateOf(v, scope);
  s.scope = scope;
  // What could not be read is asked for again.
  s.prError = null;
  s.allError = null;
  v.view = "tests";
  v.testsRows = null;
}

/** Starts reading what the current scope needs, once per head commit: the pull request's changed
 *  cases (also what the other scopes mark), and for "all" every case of the head commit. */
export function ensureTests(v, cx) {
  if (v.view !== "tests" || !v.picked) return;
  const pr = v.picked;
  const s = stateOf(v, v.tests?.scope ?? "pr");
  if (s.scope === "file" && !isGoTest(v.current()?.path)) { v.view = "diff"; return; }
  if (!s.pr && !s.prBusy && !s.prError && !v.diffBusy) {
    s.prBusy = true;
    cx.spawn(async (cx) => {
      try { const changes = await readChanges(v, pr); if (v.tests === s) s.pr = changes; } catch (e) { if (v.tests === s) s.prError = String(e?.message ?? e); }
      if (v.tests === s) { s.prBusy = false; cx.notify(); }
    });
  }
  if (s.scope === "all" && !s.all && !s.allBusy && !s.allError) {
    s.allBusy = true;
    cx.spawn(async (cx) => {
      try {
        const dir = await cloneOf(pr);
        if (!dir) throw new Error(L(`手元に clone がないので、全体は出せません（ghq get ${pr.repo} で clone すると使えます）`, `There is no clone here, so every test can't be listed (ghq get ${pr.repo} to clone it)`));
        await ensureCommit(dir, pr);
        const files = await readCases(dir, pr, pr.sha, ["-all", "-names"]);
        if (v.tests === s) s.all = { files, total: files.reduce((n, f) => n + (f.funcs ?? []).reduce((m, fn) => m + Math.max(1, fn.cases.length), 0), 0) };
      } catch (e) { if (v.tests === s) s.allError = String(e?.message ?? e); }
      if (v.tests === s) { s.allBusy = false; cx.notify(); }
    });
  }
  // Every test's rows take longer than a draw has (a search asks each of thousands of cases): they are worked out
  // after it, and the last ones stand until then.
  if (s.scope === "all" && s.all && !s.rowsDue && v.testsRows?.key !== rowsKey(v)) {
    s.rowsDue = true;
    cx.timer.after(20, (cx) => { s.rowsDue = false; if (v.tests === s && s.scope === "all") rowsOf(v); cx.notify(); });
  }
}

// What the pull request does to the tests: `groups`, its test files read at its merge base and at its
// head, compared; `gaps`, the functions it changes whose tests it doesn't (see readGaps).
async function readChanges(v, pr) {
  const files = v.whole.filter((f) => isGoTest(f.path) || isGoTest(f.from));
  const srcs = v.whole.filter((f) => f.path.endsWith(".go") && !isGoTest(f.path) && !f.generated && !f.deleted);
  if (!files.length && !srcs.length) return { groups: [], gaps: [], note: null };
  const dir = await cloneOf(pr);
  if (dir) await ensureCommit(dir, pr);
  let groups = [], h = [];
  if (files.length) {
    const base = pr.baseSha ?? await mergeBase(pr);
    const heads = files.filter((f) => !f.deleted && isGoTest(f.path)).map((f) => f.path);
    const bases = files.filter((f) => !f.added).map((f) => f.from ?? f.path).filter(isGoTest);
    let b;
    [h, b] = await Promise.all([heads.length ? readCases(dir, pr, pr.sha, heads) : [], bases.length ? readCases(dir, pr, base, bases) : []]);
    const at = (list, path) => list.find((x) => x.path === path && !x.missing && !x.error);
    groups = files.map((f) => compareFile(f.path, at(b, f.from ?? f.path)?.funcs ?? [], at(h, f.path)?.funcs ?? [], h.find((x) => x.path === f.path)?.error ?? null));
    // What changed in each changed case is worked out here, not while drawing (which has little time).
    for (const g of groups) for (const fn of g.funcs) for (const c of fn.cases) if (c.status === "changed") detailRows(c, 3);
  }
  // The gaps are a help: when they can't be read, the changed cases still show.
  let gaps = [], note = null;
  try { ({ gaps, note } = await readGaps(v, pr, dir, srcs, groups, h)); } catch (e) { note = `${L("テストが変わっていない変更を調べられませんでした", "Could not look for changes without test changes")}: ${String(e?.message ?? e)}`; }
  return { groups, gaps, note };
}

// ---- changes without test changes ---------------------------------------------------------------

const dirOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : ".");
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Whether Test function `test` (`TestUsecase_Get`, `TestGet_ok`, `Suite.TestGet`) is named for
 *  function `decl` (`usecase.Get` as `Usecase_Get`, `newFoo` as `NewFoo`), as Go tests are by custom:
 *  that name, or it and `_` and more. A method also matches a test named for the method alone. */
export function testedBy(decl, test) {
  const k = cap(test.slice(test.lastIndexOf(".") + 1).replace(/^Test_?/, ""));
  const full = cap(decl.replace(".", "_"));
  if (k === full || k.startsWith(`${full}_`)) return true;
  return decl.includes(".") && k === cap(decl.slice(decl.indexOf(".") + 1));
}

// What a diff file changes at its head: `added`, the lines added; `cuts`, for lines only removed, the
// head lines just before and after where they were (`[before, after]`, null at a hunk's edge).
function changesOf(f) {
  const added = [], cuts = [];
  let cut = false, last = null;
  for (const r of f.rows) {
    if (r.kind === "@") { if (cut) cuts.push([last, null]); cut = false; last = null; continue; }
    if (r.kind === "-") { cut = true; continue; }
    if (r.side !== "RIGHT" || r.line == null) continue;
    if (cut) cuts.push([last, r.line]);
    if (r.kind === "+") added.push(r.line);
    cut = false;
    last = r.line;
  }
  if (cut) cuts.push([last, null]);
  return { added, cuts };
}

// The first head line where `fn` (lines `line`..`end`) changes, or null: an added line in it, or
// lines removed from between two of its lines (not from just before or after it, a comment above it).
function changedAt(fn, { added, cuts }) {
  const at = added.filter((l) => l >= fn.line && l <= fn.end);
  for (const [a, b] of cuts) if (a != null && b != null && a >= fn.line && b <= fn.end) at.push(b);
  return at.length ? Math.min(...at) : null;
}

// The functions the pull request changes (in Go files that aren't tests or generated) whose tests
// it leaves as they were: the Test functions named for them in their package's folder, unchanged,
// or none at all. Each `{ path, name, line, end, tests }`, `line` its first changed line. Without a
// clone only the pull request's own test files are searched, which `note` says.
async function readGaps(v, pr, dir, srcs, groups, headTests) {
  if (!srcs.length) return { gaps: [], note: null };
  const decls = await readCases(dir, pr, pr.sha, ["-decls", ...srcs.map((f) => f.path)]);
  const tests = dir ? await readCases(dir, pr, pr.sha, ["-all", "-names", "-in", [...new Set(srcs.map((f) => dirOf(f.path)))].join(",")]) : headTests;
  const note = dir ? null : L("手元に clone がないので、対応するテストはこの PR で変わったテストファイルの中だけで探しました。", "There is no clone here, so tests were looked for only among the test files this pull request changes.");
  const changed = new Set();
  for (const g of groups) for (const f of g.funcs) if (f.status !== "same" && f.status !== "removed") changed.add(`${g.path}\t${f.name}`);
  const gaps = [];
  for (const f of srcs) {
    const funcs = decls.find((x) => x.path === f.path)?.funcs ?? [];
    const changes = changesOf(f);
    const here = tests.filter((x) => !x.missing && dirOf(x.path) === dirOf(f.path));
    for (const fn of funcs) {
      const line = changedAt(fn, changes);
      if (line == null) continue;
      const named = here.flatMap((x) => (x.funcs ?? []).filter((tf) => testedBy(fn.name, tf.name)).map((tf) => ({ path: x.path, name: tf.name })));
      if (named.some((x) => changed.has(`${x.path}\t${x.name}`))) continue;
      gaps.push({ path: f.path, name: fn.name, line, end: fn.end, tests: named });
    }
  }
  return { gaps, note };
}

// ---- what kind of case a name says -------------------------------------------------------------

const OK = /^(ok|正常系?|success|valid|happy)(?![A-Za-z0-9])/i;
const ERR = /^(err|error|ng|fail|failure|異常系?|invalid)(?![A-Za-z0-9])/i;
/** "ok" for a case named as one that should succeed (`ok: …`), "err" for one that should fail
 *  (`err: …`, `ng …`), else null. */
export const caseKind = (name) => (OK.test(name) ? "ok" : ERR.test(name) ? "err" : null);

// How many of the cases (removed ones left out) are named as succeeding and as failing.
function kinds(cases) {
  const n = { ok: 0, err: 0 };
  for (const c of cases) { if (c.status === "removed") continue; const k = caseKind(c.name); if (k) n[k]++; }
  return n;
}

// ---- comparing ---------------------------------------------------------------------------------

// Items keyed by name, a repeated name counted ("name", "name#2"), so each keeps its partner.
function byName(list) {
  const seen = new Map(), out = new Map();
  for (const x of list) {
    const n = (seen.get(x.name) ?? 0) + 1;
    seen.set(x.name, n);
    out.set(n === 1 ? x.name : `${x.name}#${n}`, x);
  }
  return out;
}

// A changed case's fields that differ, by key (positional ones by place).
function fieldChanges(a, b) {
  const keyed = (fs) => new Map((fs ?? []).map((f, i) => [f[0] || `#${i}`, f]));
  const ma = keyed(a.fields), mb = keyed(b.fields);
  const out = [];
  for (const [k, f] of mb) { const o = ma.get(k); if (!o || o[1] !== f[1]) out.push({ key: f[0], old: o?.[1] ?? null, now: f[1] }); }
  for (const [k, o] of ma) if (!mb.has(k)) out.push({ key: o[0], old: o[1], now: null });
  return out;
}

/** One file's Test functions, base against head: each `{ name, status, rest, line, oldLine, cases }`
 *  with status added / removed / changed / same; `rest` says the steps around the cases changed.
 *  A case is `{ name, status, line, oldLine, renamed?, fields? }`. */
export function compareFile(path, baseFuncs, headFuncs, error = null) {
  const bf = byName(baseFuncs), hf = byName(headFuncs);
  const funcs = [];
  const one = (c, status, side) => ({ name: c.name, status, line: side === "RIGHT" ? c.line : null, oldLine: side === "LEFT" ? c.line : null, end: c.end });
  for (const [k, h] of hf) {
    const b = bf.get(k);
    if (!b) { funcs.push({ name: h.name, status: "added", rest: false, line: h.line, oldLine: null, end: h.end, cases: h.cases.map((c) => one(c, "added", "RIGHT")) }); continue; }
    const bc = byName(b.cases), hc = byName(h.cases);
    const cases = [];
    const gone = [], come = [];
    for (const [ck, c] of hc) {
      const o = bc.get(ck);
      if (!o) { come.push(c); continue; }
      cases.push(o.src === c.src ? { ...one(c, "same", "RIGHT"), oldLine: o.line } : { ...one(c, "changed", "RIGHT"), oldLine: o.line, fields: fieldChanges(o, c) });
    }
    for (const [ck, o] of bc) if (!hc.has(ck)) gone.push(o);
    // A case renamed and nothing else: the same body under another name.
    for (const c of come) {
      const at = gone.findIndex((o) => o.body && o.body === c.body);
      if (at >= 0) { const o = gone.splice(at, 1)[0]; cases.push({ ...one(c, "changed", "RIGHT"), oldLine: o.line, renamed: o.name, fields: [] }); }
      else cases.push(one(c, "added", "RIGHT"));
    }
    for (const o of gone) cases.push(one(o, "removed", "LEFT"));
    cases.sort((x, y) => (x.line ?? x.oldLine) - (y.line ?? y.oldLine));
    const rest = b.rest !== h.rest;
    const status = rest || cases.some((c) => c.status !== "same") ? "changed" : "same";
    funcs.push({ name: h.name, status, rest, line: h.line, oldLine: b.line, end: h.end, cases });
  }
  for (const [k, b] of bf) if (!hf.has(k)) funcs.push({ name: b.name, status: "removed", rest: false, line: null, oldLine: b.line, end: b.end, cases: b.cases.map((c) => one(c, "removed", "LEFT")) });
  funcs.sort((x, y) => (x.line ?? x.oldLine) - (y.line ?? y.oldLine));
  return { path, error, funcs };
}

/** How many cases each status has; a Test function without cases counts as one. */
export function tally(groups) {
  const n = { added: 0, changed: 0, removed: 0 };
  for (const g of groups) for (const f of g.funcs) {
    if (!f.cases.length || f.status === "added" || f.status === "removed") { if (f.status !== "same") n[f.status] += Math.max(1, f.cases.length); continue; }
    for (const c of f.cases) if (c.status !== "same") n[c.status]++;
    if (f.rest && f.cases.every((c) => c.status === "same")) n.changed++;
  }
  return n;
}

// ---- the difference between two strings, by words -------------------------------------------

const tokens = (s) => s.match(/[A-Za-z0-9_]+|\s+|[^A-Za-z0-9_\s]/gu) ?? [];

/** `[oldSegs, newSegs]`, each `[{ text, on }]` with `on` for what the other lacks. Long strings
 *  fall back to the common start and end: the table below grows as their product, and a drawing
 *  that runs too long is cut off. */
export function wordDiff(a, b) {
  const x = tokens(a), y = tokens(b);
  if (x.length * y.length > 4000) {
    let p = 0;
    while (p < x.length && p < y.length && x[p] === y[p]) p++;
    let q = 0;
    while (q < x.length - p && q < y.length - p && x[x.length - 1 - q] === y[y.length - 1 - q]) q++;
    const seg = (t) => [{ text: t.slice(0, p).join(""), on: false }, { text: t.slice(p, t.length - q).join(""), on: true }, { text: t.slice(t.length - q).join(""), on: false }].filter((s) => s.text);
    return [seg(x), seg(y)];
  }
  // Longest common subsequence, then walked from the start.
  const m = x.length, n = y.length;
  const d = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) d[i][j] = x[i] === y[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
  const ox = [], oy = [];
  const put = (out, text, on) => { const last = out[out.length - 1]; if (last && last.on === on) last.text += text; else out.push({ text, on }); };
  let i = 0, j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && x[i] === y[j]) { put(ox, x[i++], false); put(oy, y[j++], false); }
    else if (j < n && (i >= m || d[i][j + 1] >= d[i + 1][j])) put(oy, y[j++], true);
    else put(ox, x[i++], true);
  }
  return [ox, oy];
}

// The part of a long line around its first change, so a row shows what changed.
function around(segs, before = 36) {
  let at = 0;
  for (const s of segs) { if (s.on) break; at += s.text.length; }
  if (at <= before) return segs;
  let cut = at - before;
  const out = [{ text: "…", on: false }];
  for (const s of segs) {
    if (cut >= s.text.length) { cut -= s.text.length; continue; }
    out.push({ text: s.text.slice(cut), on: s.on });
    cut = 0;
  }
  return out;
}

// ---- the rows -----------------------------------------------------------------------------------

const caseKey = (path, func, name) => `${path}\t${func}\t${name}`;

// The pull request's statuses by case and by function, to mark them in the other scopes.
function marks(s) {
  const m = new Map();
  for (const g of s.pr?.groups ?? []) for (const f of g.funcs) {
    if (f.status !== "same") m.set(caseKey(g.path, f.name, ""), f.rest && f.status === "changed" ? "changed" : f.status);
    for (const c of f.cases) if (c.status !== "same") m.set(caseKey(g.path, f.name, c.name), c.status);
  }
  return m;
}

// A changed case's rows below it: what each changed field was and is (the name, when renamed).
// Worked out once per case and kept on it: they are drawn again at every fold.
function detailRows(c, depth) {
  if (c.detail) return c.detail;
  const rows = (c.detail = []);
  if (c.renamed != null) { const [o, n] = wordDiff(c.renamed, c.name); rows.push({ kind: "field", depth, sign: "-", label: L("名前", "name"), segs: o }, { kind: "field", depth, sign: "+", label: L("名前", "name"), segs: n }); }
  const fs = c.fields ?? [];
  for (const f of fs.slice(0, FIELDS_SHOWN)) {
    const [o, n] = wordDiff(f.old ?? "", f.now ?? "");
    if (f.old != null) rows.push({ kind: "field", depth, sign: "-", label: f.key, segs: around(o) });
    if (f.now != null) rows.push({ kind: "field", depth, sign: "+", label: f.key, segs: around(n) });
  }
  if (fs.length > FIELDS_SHOWN) rows.push({ kind: "note", depth, text: L(`ほか ${fs.length - FIELDS_SHOWN} 項目が変わりました（押すと差分へ）`, `${fs.length - FIELDS_SHOWN} more field(s) changed (press for the diff)`), path: null });
  if (c.status === "changed" && c.renamed == null && !fs.length) rows.push({ kind: "note", depth, text: L("中身が変わりました（押すと差分へ）", "Its body changed (press for the diff)"), path: null });
  return rows;
}

// Whether a fold is open: one that starts open (`starts`) stays so until closed (`shut`), any other
// stays closed until opened (`open`).
const isOpen = (s, key, starts) => (starts ? !s.shut.has(key) : s.open.has(key));

// One file's functions: in "pr", those with changes (their unchanged cases folded); in "file", all
// of them, unchanged functions folded.
function groupRows(s, g, scope, rows) {
  for (const f of g.funcs) {
    if (scope === "pr" && f.status === "same") continue;
    const fkey = `f\t${g.path}\t${f.name}`;
    const cases = f.cases;
    const starts = f.status !== "same";
    const open = isOpen(s, fkey, starts);
    rows.push({ kind: "func", depth: 1, key: fkey, path: g.path, f, fold: cases.length ? open : null, starts, line: f.line ?? f.oldLine, end: f.end, side: f.line != null ? "RIGHT" : "LEFT" });
    if (!open || !cases.length) continue;
    const shown = f.status === "added" || f.status === "removed" ? cases : cases.filter((c) => c.status !== "same");
    const hidden = cases.length - shown.length;
    const more = `m\t${g.path}\t${f.name}`;
    const all = s.open.has(more) || f.status === "same";
    for (const c of all ? cases : shown) {
      rows.push({ kind: "case", depth: 2, path: g.path, c, status: c.status, line: c.line ?? c.oldLine, end: c.end, side: c.line != null ? "RIGHT" : "LEFT" });
      if (c.status === "changed") rows.push(...detailRows(c, 3).map((r) => ({ ...r, path: g.path, line: c.line, end: c.end, side: "RIGHT" })));
    }
    if (hidden > 0 && f.status !== "same") rows.push({ kind: "more", depth: 2, key: more, n: hidden, open: all });
  }
}

// Every test of the head commit as a tree: folders (one-child chains joined), files, functions, cases.
function treeRows(s, query) {
  const m = marks(s), touched = new Set((s.pr?.groups ?? []).map((g) => g.path));
  // (Asked for every case: only in the files the pull request touches is there one to find.)
  const markOf = (path, func, name) => (touched.has(path) ? m.get(caseKey(path, func, name)) : undefined);
  const q = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (...parts) => { const t = parts.join(" ").toLowerCase(); return q.every((w) => t.includes(w)); };
  // The tree: dirs map to children, files carry their functions (only matching cases when searching).
  const root = { dirs: new Map(), files: [] };
  for (const file of s.all.files) {
    if (!file.funcs?.length) continue;
    const funcs = [];
    for (const f of file.funcs) {
      const cases = q.length ? f.cases.filter((c) => hit(file.path, f.name, c.name)) : f.cases;
      if (q.length && !cases.length && !hit(file.path, f.name)) continue;
      funcs.push({ ...f, cases: q.length && !hit(file.path, f.name) ? cases : f.cases });
    }
    if (!funcs.length) continue;
    const parts = file.path.split("/");
    let at = root;
    for (const p of parts.slice(0, -1)) { if (!at.dirs.has(p)) at.dirs.set(p, { dirs: new Map(), files: [] }); at = at.dirs.get(p); }
    at.files.push({ path: file.path, name: parts[parts.length - 1], funcs });
  }
  const count = (node) => {
    let n = 0, c = 0;
    for (const d of node.dirs.values()) { const x = count(d); n += x.n; c += x.c; }
    for (const f of node.files) for (const fn of f.funcs) {
      n += Math.max(1, fn.cases.length);
      c += fn.cases.filter((x) => markOf(f.path, fn.name, x.name)).length + (!fn.cases.length && markOf(f.path, fn.name, "") ? 1 : 0);
    }
    node.n = n; node.c = c;
    return node;
  };
  count(root);
  const rows = [];
  const walk = (node, depth, prefix) => {
    for (const [name, d0] of [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      let d = d0, label = name;
      while (d.dirs.size === 1 && d.files.length === 0) { const [n2, d2] = [...d.dirs.entries()][0]; label += `/${n2}`; d = d2; }
      const key = `d\t${prefix}${label}`;
      const open = q.length > 0 || s.open.has(key);
      rows.push({ kind: "dir", depth, key, label, n: d.n, c: d.c, fold: q.length ? null : open, starts: false });
      if (open) walk(d, depth + 1, `${prefix}${label}/`);
    }
    for (const f of node.files.sort((a, b) => a.name.localeCompare(b.name))) {
      if (rows.length > MAX_ROWS) return;
      const key = `F\t${f.path}`;
      const open = q.length > 0 || s.open.has(key);
      const n = f.funcs.reduce((x, fn) => x + Math.max(1, fn.cases.length), 0);
      rows.push({ kind: "tfile", depth, key, path: f.path, label: f.name, n, fold: q.length ? null : open, starts: false });
      if (!open) continue;
      for (const fn of f.funcs) {
        const fkey = `f\t${f.path}\t${fn.name}`;
        const fopen = q.length > 0 || s.open.has(fkey);
        rows.push({ kind: "func", depth: depth + 1, key: fkey, path: f.path, f: { ...fn, status: markOf(f.path, fn.name, "") ?? "same" }, fold: fn.cases.length ? fopen : null, starts: false, line: fn.line, end: fn.end, side: "RIGHT", n: fn.cases.length });
        if (fopen) for (const c of fn.cases) rows.push({ kind: "case", depth: depth + 2, path: f.path, c, status: markOf(f.path, fn.name, c.name) ?? "same", line: c.line, end: c.end, side: "RIGHT" });
      }
    }
  };
  walk(root, 0, "");
  return { rows, n: root.n, c: root.c };
}

// What the rows of the current scope depend on.
const rowsKey = (v, s = v.tests) => `${s.scope}|${s.scope === "file" ? v.current()?.path : ""}|${s.scope === "all" ? v.testsSearch.value() : ""}|${[...s.open].join(",")}|${[...s.shut].join(",")}|${Boolean(s.pr)}|${Boolean(s.all)}`;

/** The rows of the current scope, cached until something they depend on changes. */
function rowsOf(v) {
  const s = v.tests;
  const key = rowsKey(v);
  if (v.testsRows?.key === key) return v.testsRows;
  let rows = [], extra = {};
  if (s.scope === "all" && s.all) { const t = treeRows(s, v.testsSearch.value()); rows = t.rows; extra = { n: t.n, c: t.c }; }
  else if (s.scope !== "all" && s.pr) {
    // First, in "pr": what the pull request changes without changing its tests.
    if (s.scope === "pr" && (s.pr.gaps.length || s.pr.note)) {
      const open = isOpen(s, "gaps", true);
      rows.push({ kind: "section", depth: 0, key: "gaps", n: s.pr.gaps.length, fold: s.pr.gaps.length ? open : null, starts: true });
      if (open) for (const g of s.pr.gaps) rows.push({ kind: "gap", depth: 1, path: g.path, g, line: g.line, end: g.end, side: "RIGHT" });
      if (s.pr.note) rows.push({ kind: "note", depth: 1, text: s.pr.note, path: null });
    }
    const groups = s.scope === "file" ? s.pr.groups.filter((g) => g.path === v.current()?.path) : s.pr.groups;
    for (const g of groups) {
      if (s.scope === "pr" && !g.error && g.funcs.every((f) => f.status === "same")) continue;
      if (s.scope === "pr") rows.push({ kind: "file", depth: 0, path: g.path, n: tally([g]), line: null, side: "RIGHT" });
      if (g.error) rows.push({ kind: "note", depth: 1, text: `${L("読めませんでした", "Could not read")}: ${g.error}`, path: null });
      groupRows(s, g, s.scope, rows);
    }
  }
  if (rows.length > MAX_ROWS) {
    rows.length = MAX_ROWS - 1;
    rows.push({ kind: "note", depth: 0, text: L("多いので、ここまでを出しています。絞り込むと、残りも出せます。", "Too many to show: these are the first. Filter to see the rest."), path: null });
  }
  v.testsRows = { key, rows, sizes: rows.map((r) => H[r.kind === "tfile" ? "file" : r.kind] ?? 24), ...extra };
  return v.testsRows;
}

/** A press on row `i`: a fold opens or closes, anything else goes to its line. */
export function pressTestRow(v, i, cx) {
  const row = v.testsRows?.rows[i];
  if (!row) return;
  const s = v.tests;
  if (row.kind === "more") { if (s.open.has(row.key)) s.open.delete(row.key); else s.open.add(row.key); return; }
  if (row.fold != null) {
    const set = row.starts ? s.shut : s.open;
    if (set.has(row.key)) set.delete(row.key); else set.add(row.key);
    return;
  }
  if (row.path && row.line != null) v.jumpToLine(row.path, row.line, row.side, cx, row.end ?? row.line);
  else if (row.path) v.jumpToLine(row.path, null, "RIGHT", cx);
}

// ---- drawing ------------------------------------------------------------------------------------

const STATUS = {
  added: () => [L("追加", "Added"), "ansi2"],
  changed: () => [L("変更", "Changed"), "ansi3"],
  removed: () => [L("削除", "Removed"), "ansi1"],
};

function badge(t, status) {
  const s = STATUS[status];
  if (!s) return div().w(36).flex_none();
  const [label, color] = s();
  return div().w(36).flex_none().h(17).flex().items_center().justify_center().rounded(R.sm).bg(t[color] + "33").text_size(10).font_medium().text_color(t[color]).child(label);
}

function segsEl(t, segs, sign) {
  const color = sign === "-" ? t.ansi1 : t.ansi2;
  return h_flex().min_w(0).overflow_hidden().whitespace_nowrap().children(segs.map((s) => div().flex_none().when(s.on, (el) => el.bg(color + "40").text_color(t.foreground)).child(s.text)));
}

function row(v, t, r, i) {
  const pad = 12 + r.depth * 16;
  const base = h_flex().w_full().h(v.testsRows.sizes[i]).flex_none().pl(pad).pr(12).gap(6).items_center().text_size(12).hover((s) => s.bg(t.hover));
  const caret = (open) => (open == null ? div().w(12).flex_none() : ico(open ? "chevron-down" : "chevron-right", 12, t.dim));
  const count = (n, c) => div().flex_none().text_size(11).text_color(t.dim).child(c ? L(`${n} 件・PR で ${c} 件`, `${n} · ${c} in this PR`) : String(n));
  switch (r.kind) {
    case "file": {
      const n = r.n, parts = [n.added && L(`追加 ${n.added}`, `+${n.added}`), n.changed && L(`変更 ${n.changed}`, `~${n.changed}`), n.removed && L(`削除 ${n.removed}`, `−${n.removed}`)].filter(Boolean);
      return base.pt(6).border_t(1).border_color(t.border).text_color(t.foreground).cursor_pointer()
        .child(div().flex_1().min_w(0).truncate().font_family(settings().font_family ?? "JetBrains Mono").font_medium().child(r.path))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(parts.join("・")));
    }
    case "dir":
      return base.cursor_pointer().text_color(t.muted).child(caret(r.fold)).child(div().flex_1().min_w(0).truncate().child(`${r.label}/`)).child(count(r.n, r.c));
    case "tfile":
      return base.cursor_pointer().font_family(settings().font_family ?? "JetBrains Mono").text_color(t.foreground).child(caret(r.fold)).child(div().flex_1().min_w(0).truncate().child(r.label)).child(count(r.n, 0));
    case "func": {
      const f = r.f, single = !f.cases.length;
      const k = kinds(f.cases);
      return base.cursor_pointer()
        .child(caret(r.fold))
        .child(single || f.status === "added" || f.status === "removed" ? badge(t, f.status) : div().w(36).flex_none())
        .child(div().flex_1().min_w(0).truncate().font_family(settings().font_family ?? "JetBrains Mono").font_medium().text_color(f.status === "removed" ? t.dim : t.foreground).when(f.status === "removed", (el) => el.line_through()).child(f.name))
        .when(f.rest && f.cases.length > 0, (el) => el.child(div().flex_none().px(6).h(17).flex().items_center().rounded(R.sm).bg(t.ansi3 + "26").text_size(10).text_color(t.ansi3)
          .tooltip(L("ケース以外（準備・確かめ方など）が変わりました", "What surrounds the cases (setup, checks) changed")).child(L("手順の変更", "Steps changed"))))
        .when(k.ok + k.err > 0, (el) => el.child(div().flex_none().text_size(11).text_color(k.ok && k.err ? t.dim : t.ansi3)
          .tooltip(L("ケース名の頭（ok: / err: など）で数えています。消えたケースは数えません", "Counted by how cases are named (ok: / err: and the like); removed ones aren't counted"))
          .child(k.ok && k.err ? L(`正常系 ${k.ok}・異常系 ${k.err}`, `ok ${k.ok} · err ${k.err}`) : k.ok ? L(`正常系 ${k.ok}・異常系なし`, `ok ${k.ok} · no err`) : L(`正常系なし・異常系 ${k.err}`, `no ok · err ${k.err}`))))
        .when(f.cases.length > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(L(`${f.cases.length} ケース`, `${f.cases.length} case${f.cases.length === 1 ? "" : "s"}`))));
    }
    case "section":
      return base.pt(4).cursor_pointer().text_color(t.foreground)
        .tooltip(L("この PR で中身が変わった関数のうち、同じフォルダにある名前の対応するテスト（TestType_Method など）が変わっていないもの", "Functions this pull request changes whose tests (named for them, as TestType_Method, in the same folder) it doesn't change"))
        .child(caret(r.fold)).child(ico("circle-help", 12, t.ansi3))
        .child(div().flex_1().min_w(0).truncate().font_medium().child(L(`テストが変わっていない変更（${r.n}）`, `Changes without test changes (${r.n})`)));
    case "gap": {
      const g = r.g;
      return base.cursor_pointer()
        .child(div().w(12).flex_none())
        .child(div().flex_none().max_w(320).truncate().font_family(settings().font_family ?? "JetBrains Mono").text_color(t.foreground).child(g.name))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(g.path))
        .child(div().flex_none().max_w(360).truncate().text_size(11).text_color(g.tests.length ? t.muted : t.ansi3)
          .child(g.tests.length ? L(`${g.tests.slice(0, 2).map((x) => x.name).join("・")}${g.tests.length > 2 ? ` ほか ${g.tests.length - 2}` : ""} は変わっていません`, `${g.tests.slice(0, 2).map((x) => x.name).join(", ")}${g.tests.length > 2 ? ` +${g.tests.length - 2}` : ""} unchanged`) : L("対応するテストが見つかりません", "No test named for it")))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(`L${g.line}`));
    }
    case "case":
      return base.cursor_pointer().when(r.status !== "same", (el) => el.bg(t[STATUS[r.status]()[1]] + "12"))
        .child(div().w(12).flex_none())
        .child(badge(t, r.status))
        .child(div().flex_1().min_w(0).truncate().text_color(r.status === "removed" ? t.dim : t.foreground).when(r.status === "removed", (el) => el.line_through()).child(r.c.name))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(r.side === "LEFT" ? L(`旧 L${r.line}`, `old L${r.line}`) : `L${r.line}`));
    case "field":
      return base.text_size(11).font_family(settings().font_family ?? "JetBrains Mono").text_color(t.muted)
        .child(div().w(12).flex_none().text_color(r.sign === "-" ? t.ansi1 : t.ansi2).child(r.sign === "-" ? "−" : "+"))
        .when(Boolean(r.label), (el) => el.child(div().flex_none().max_w(160).truncate().text_color(t.dim).child(`${r.label}:`)))
        .child(div().flex_1().min_w(0).overflow_hidden().child(segsEl(t, r.segs, r.sign)));
    case "more":
      return base.cursor_pointer().text_size(11).text_color(t.accent).child(div().w(12).flex_none()).child(r.open ? L("変更のないケースを隠す", "Hide unchanged cases") : L(`変更のない ${r.n} 件を表示`, `Show ${r.n} unchanged`));
    default:
      return base.text_size(11).text_color(t.dim).child(div().min_w(0).truncate().child(r.text));
  }
}

/** The view: its tabs (the pull request's changes, every test), then the list. In "file" scope the
 *  file bar above is the diff's, and this draws the list alone. */
export function testsPane(v, t) {
  const s = v.tests;
  if (!s) return div().flex_1();
  const error = s.scope === "all" ? s.allError : s.prError;
  const busy = s.scope === "all" ? s.allBusy || (!v.testsRows && !error) : s.prBusy || (!s.pr && !error);
  const data = busy || error ? null : s.scope === "all" ? v.testsRows : rowsOf(v);
  const n = s.pr ? tally(s.pr.groups) : null;
  const tab = (id, label, tip) => div().id(`tests-tab-${id}`).flex_none().px(10).h(24).flex().items_center().rounded(R.md).text_size(12)
    .bg(s.scope === id ? t.selected : "#00000000").text_color(s.scope === id ? t.foreground : t.muted).cursor_pointer().hover((x) => x.bg(t.hover).text_color(t.foreground))
    .tooltip(tip).on_click((_e, cx) => { s.scope = id; v.testsRows = null; cx.notify(); }).child(label);
  const empty = (text) => div().p(16).text_size(12).text_color(t.dim).child(text);
  return v_flex().flex_1().min_w(0).min_h(0)
    // Where the bar is narrow, what is on its right goes on a line of its own.
    .when(s.scope !== "file", (el) => el.child(h_flex().min_h(36).flex_none().px(10).py(4).gap(6).items_center().flex_wrap().border_b(1).border_color(t.border)
      .child(tab("pr", n ? L(`PR の変更（追加 ${n.added}・変更 ${n.changed}・削除 ${n.removed}）`, `This PR (+${n.added} ~${n.changed} −${n.removed})`) : L("PR の変更", "This PR"), L("この PR で追加・変更・削除されたテストケース", "Test cases this pull request adds, changes or removes")))
      .child(tab("all", s.all ? L(`全体（${s.all.total}）`, `All (${s.all.total})`) : L("全体", "All"), L("head の時点のテストを全部、フォルダごとに", "Every test at the head commit, by folder")))
      .child(h_flex().flex_1().flex_basis(s.scope === "all" ? 200 : 64).min_w(0).gap(6).items_center().justify_end()
        .when(s.scope === "all", (el) => el.child(div().w(280).min_w(0).child(v.inputBox("tests-search", v.testsSearch, L("ケース・関数・パスで絞り込む", "Filter by case, function or path"), t))))
        .when(s.scope === "all" && Boolean(data) && Boolean(v.testsSearch.value().trim()), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(L(`${data.n} 件`, `${data.n} found`))))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(L("Go のテスト", "Go tests"))))))
    .when(busy, (el) => el.child(empty(s.scope === "all" ? L("テストを全部読んでいます…", "Reading every test…") : L("PR の前後のテストを読んでいます…", "Reading the tests before and after the PR…"))))
    .when(Boolean(error), (el) => el.child(div().p(16).text_size(12).text_color(t.blocked).child(error)))
    // A short list is a plain scroll area (rows with their own handlers); a long one (every test)
    // a virtual list. Either stays in place when it has no rows (a search that matches nothing).
    .when(Boolean(data), (el) => el.child(div().id("tests-area").flex_1().min_h(0).relative()
      // The scroll area fills a holder pinned to the edges: on the pinned element itself, the area took
      // its rows' height and ran past the bottom, with nothing to scroll.
      .when(data.rows.length <= PLAIN_ROWS, (el) => el
        .child(div().absolute().inset_0().child(v_flex().id(`tests-plain-${s.scope}`).size_full().overflow_y_scroll()
          .children(data.rows.map((r, i) => row(v, t, r, i).id(`tr-${s.scope}-${i}`).on_click((_e, cx) => { pressTestRow(v, i, cx); cx.notify(); })))))
        .child(Scrollbar.vertical(`tests-plain-${s.scope}`).viewport_from_layout().absolute().inset_0()))
      .when(data.rows.length > PLAIN_ROWS, (el) => el
        .child(div().absolute().inset_0().child(v_virtual_list("tests-list", data.rows.length, data.sizes, (i) => `${s.key}-${s.scope}-${i}`,
          (range) => data.rows.slice(range.start, range.end).map((r, k) => row(v, t, r, range.start + k)))
          .on_item_click((key, cx) => { pressTestRow(v, Number(key.slice(key.lastIndexOf("-") + 1)), cx); cx.notify(); })
          .size_full()))
        .child(Scrollbar.vertical("tests-list").viewport_from_layout().absolute().inset_0()))
      .when(data.rows.length === 0, (el) => el.child(div().absolute().top(0).left(0).child(empty(s.scope === "all"
        ? (v.testsSearch.value().trim() ? L("当てはまるケースはありません。", "No case matches.") : L("Go のテストがありません。", "There are no Go tests."))
        : s.scope === "file" ? L("このファイルには Test 関数がありません。", "This file has no Test function.") : L("この PR では Go のテストケースは変わっていません。", "This pull request changes no Go test case.")))))));
}
