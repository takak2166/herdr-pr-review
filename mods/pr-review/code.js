// Reading a pull request's files as they are at its head commit, and finding where a name
// is defined and used, in the local clone of its repository (~/ghq/<host>/<owner>/<repo>).
// Nothing in the clone's working tree is touched: files are read out of git's objects, and
// the only write to the clone is fetching the pull request's commit when it doesn't have it yet.
// For Go, gopls finds the uses in a copy of the commit's files in a cache folder (gopls-refs.sh).

import { exec, home, appHome } from "herdr";
import * as fs from "fs/promises";
import { api, hostOf } from "./github.js";
import { languageOf, highlightLine } from "./highlight.js";
import { L } from "./i18n.js";

const NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
// Extensions searched together: a name defined in one is used from the others.
const FAMILIES = [
  { exts: ["go"], patterns: (n) => [`^func (\\([^)]+\\) )?${n}[[(]`, `^type +${n}([ []|$)`, `^[[:space:]]*(var|const) +${n}([^A-Za-z0-9_]|$)`, `^[[:space:]]+(${n}|[A-Za-z0-9_]+(, *[A-Za-z0-9_]+)*, *${n})(, *[A-Za-z0-9_]+)* *:= `,`^[[:space:]]+${n}( +[]A-Za-z0-9_.*[]+)? += `] },
  { exts: ["ts", "tsx", "js", "jsx", "mts", "cts", "mjs", "cjs"], patterns: (n) => [
    `(^|[^A-Za-z0-9_$.])(function\\*?|class|interface|type|enum|const|let|var) +${n}([^A-Za-z0-9_$]|$)`,
    `^[[:space:]]*(public +|private +|protected +|static +|async +|readonly +)*${n} *(<[^>]*>)?\\([^)]*\\) *(:[^={]+)?\\{`,
  ] },
  { exts: ["proto"], patterns: (n) => [`^[[:space:]]*(message|service|enum|rpc) +${n}([^A-Za-z0-9_]|$)`] },
];
const GENERIC = (n) => [`(^|[^A-Za-z0-9_.])(def|class|func|fn|function|type|struct|interface|enum|const|let|var|message|service|rpc) +${n}([^A-Za-z0-9_]|$)`];
const ext = (path) => (path.includes(".") ? path.split(".").pop().toLowerCase() : "");

/** The word at `offset` in `text` (the selection's start when nothing is selected), or null. */
export function wordAt(text, start, end) {
  if (end > start) { const picked = text.slice(start, end).trim(); return NAME.test(picked) ? picked : null; }
  let a = start, b = start;
  while (a > 0 && /[A-Za-z0-9_$]/.test(text[a - 1])) a--;
  while (b < text.length && /[A-Za-z0-9_$]/.test(text[b])) b++;
  const word = text.slice(a, b);
  return NAME.test(word) ? word : null;
}

/** The diff between two commits of the clone `dir`, as GitHub writes one; of `paths` only when given. */
export async function gitDiff(dir, from, to, paths = null) {
  const r = await exec("git", ["-C", dir, "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "diff", "--no-ext-diff", "--no-color", "-M", from, to, ...(paths ? ["--", ...paths] : [])], { timeout: 60000 });
  if (r.code !== 0) throw new Error(`git diff: ${r.stderr.trim().split("\n")[0]}`);
  return r.stdout;
}

// Where a pull request's repository is cloned, as ghq lays clones out (from the home folder).
const clonePath = (pr) => `ghq/${hostOf(pr.url)}/${pr.repo}`;

/** What to say when that clone is missing. */
export const noClone = (pr) => L(`${pr.repo} のクローンが ~/${clonePath(pr)} にありません`, `No clone of ${pr.repo} at ~/${clonePath(pr)}`);

/** The local clone of a pull request's repository, or null when there is none. (A branch here is read in its own folder.) */
export async function cloneOf(pr) {
  if (pr.local) return pr.dir;
  const dir = `${home()}/${clonePath(pr)}`;
  return (await fs.exists(`${dir}/.git`)) ? dir : null;
}

/** The clone has the pull request's head commit; it is fetched when it doesn't. */
export async function ensureCommit(dir, pr) {
  const has = await exec("git", ["-C", dir, "cat-file", "-e", `${pr.sha}^{commit}`]);
  if (has.code === 0) return;
  // The commit itself, not the pull request's branch: that may have been pushed over since.
  const got = await exec("git", ["-C", dir, "fetch", "--quiet", "--no-tags", "origin", pr.sha], { timeout: 120000 });
  if (got.code !== 0) throw new Error(`${L("PR のコミットを取得できませんでした", "Could not fetch the pull request's commit")}: ${got.stderr.trim().split("\n")[0]}`);
}

/** One file of the pull request at its head commit, as text. From the clone when there is one, else from GitHub. */
export async function fileAt(pr, path) {
  const dir = await cloneOf(pr);
  if (dir) {
    await ensureCommit(dir, pr);
    const r = await exec("git", ["-C", dir, "show", `${pr.sha}:${path}`]);
    if (r.code !== 0) throw new Error(L(`このコミットに ${path} はありません。`, `${path} is not in this commit.`));
    return r.stdout;
  }
  return api(hostOf(pr.url), ["-H", "Accept: application/vnd.github.raw", `repos/${pr.repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${pr.sha}`]);
}

/** Where `name` is defined in the pull request's repository at its head commit:
 *  `[{ path, line, text }]`, the likeliest first (the file you are in, then its folder, tests last).
 *  `member`: the name was written after a `.`, so a variable of a function can't be it.
 *  A search by the shapes definitions take in each language -- not a type-aware one. */
export async function definitions(pr, name, fromPath, { member = false } = {}) {
  if (!NAME.test(name)) return [];
  const dir = await cloneOf(pr);
  if (!dir) throw new Error(L(`${noClone(pr)}。定義を探せません。`, `${noClone(pr)}, so definitions can't be looked up.`));
  await ensureCommit(dir, pr);
  const family = FAMILIES.find((f) => f.exts.includes(ext(fromPath)));
  const escaped = name.replace(/\$/g, "\\$");
  const patterns = (family?.patterns ?? GENERIC)(escaped);
  const globs = family ? family.exts.map((e) => `*.${e}`) : [];
  const go = Boolean(family?.exts.includes("go"));
  // For Go, -p also prints the top-level line each match is under (`sha:path=N=func …`), which
  // tells a function's variable from a `var (` / `const (` block's entry.
  const r = await exec("git", ["-C", dir, "grep", "-n", "-I", "-E", ...(go ? ["-p"] : []), ...patterns.flatMap((p) => ["-e", p]), pr.sha, "--", ...globs], { timeout: 60000 });
  // git grep exits 1 when nothing matches.
  if (r.code > 1) throw new Error(`git grep: ${r.stderr.trim().split("\n")[0]}`);
  const found = [];
  const under = new Map();
  for (const line of r.stdout.split("\n")) {
    const head = /^[0-9a-f]+:(.*?)=\d+=(.*)$/.exec(line);
    if (head) { under.set(head[1], head[2]); continue; }
    const m = /^[0-9a-f]+:(.*?):(\d+):(.*)$/.exec(line);
    if (!m) continue;
    if (!/^\s/.test(m[3])) under.set(m[1], m[3]);
    // An indented match inside a function (`x := …`, `x = …`, `var x`) is a variable of that function:
    // seen only in its own file, never as a member (`v := u.v(…)` is not the method `v`), and only
    // a definition when it makes the variable, not when it gives it a new value.
    else if (go && /^func[\s(]/.test(under.get(m[1]) ?? "")) {
      if (member || m[1] !== fromPath || !(/:=/.test(m[3]) || /^\s+(var|const)\s/.test(m[3]))) continue;
    }
    found.push({ path: m[1], line: Number(m[2]), text: m[3].trim().slice(0, 160) });
  }
  return found.sort(byNearness(fromPath)).slice(0, 40);
}

// The likeliest first: the file you are in, then its folder, then the rest; tests, mocks and
// generated code after everything else. Within those, by path and line.
function byNearness(fromPath) {
  const folder = fromPath.split("/").slice(0, -1).join("/");
  const rank = (d) => (d.path === fromPath ? 0 : d.path.startsWith(`${folder}/`) ? 1 : 2) + (/(_test\.go|\.(test|spec)\.\w+|\/mock\/|\/mocks?\/|\/gen\/|\.pb\.go)/.test(d.path) ? 4 : 0);
  return (a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path) || a.line - b.line;
}

/** Who last changed line `line` (from 1) of `path` as it is at the pull request's head commit, as
 *  `git blame` tells: `{ sha, author, at (ms), summary }`, or null when the clone has no such line. */
export async function blameLine(pr, path, line) {
  const dir = await cloneOf(pr);
  if (!dir) throw new Error(L(`${noClone(pr)}。行の履歴を見られません。`, `${noClone(pr)}, so the line's history can't be read.`));
  await ensureCommit(dir, pr);
  const r = await exec("git", ["-C", dir, "blame", "--porcelain", "-L", `${line},${line}`, pr.sha, "--", path], { timeout: 30000 });
  if (r.code !== 0) return null;
  const lines = r.stdout.split("\n");
  const field = (key) => lines.find((l) => l.startsWith(`${key} `))?.slice(key.length + 1) ?? "";
  const sha = lines[0]?.split(" ")[0] ?? "";
  if (!/^[0-9a-f]{40}$/.test(sha)) return null;
  return { sha, author: field("author"), at: Number(field("author-time")) * 1000, summary: field("summary") };
}

// At most this many places are listed for a name's uses.
const MAX_REFS = 200;

/** Where `name` is used in the pull request's repository at its head commit: every line with it as
 *  a whole word, in the files of the same language family as `fromPath` (all files when it has
 *  none), the nearest first; `{ refs: [{ path, line, text }], total }`, `total` above the list's
 *  length when it was cut. A search for the word -- it finds the name in comments and strings too,
 *  and other things of the same name. */
export async function references(pr, name, fromPath) {
  if (!NAME.test(name)) return { refs: [], total: 0 };
  const dir = await cloneOf(pr);
  if (!dir) throw new Error(L(`${noClone(pr)}。参照を探せません。`, `${noClone(pr)}, so uses can't be looked up.`));
  await ensureCommit(dir, pr);
  const family = FAMILIES.find((f) => f.exts.includes(ext(fromPath)));
  const globs = family ? family.exts.map((e) => `*.${e}`) : [];
  const r = await exec("git", ["-C", dir, "grep", "-n", "-I", "-w", "-F", "-e", name, pr.sha, "--", ...globs], { timeout: 60000 });
  if (r.code > 1) throw new Error(`git grep: ${r.stderr.trim().split("\n")[0]}`);
  const found = r.stdout.split("\n").filter(Boolean).map((line) => {
    const m = /^[0-9a-f]+:(.*?):(\d+):(.*)$/.exec(line);
    return m && inCode(m[3], name, languageOf(m[1])) ? { path: m[1], line: Number(m[2]), text: m[3].trim().slice(0, 160) } : null;
  }).filter(Boolean);
  return { refs: found.sort(byNearness(fromPath)).slice(0, MAX_REFS), total: found.length };
}

// Whether `name` appears in `text` as a word of code: not only inside a string or a comment, as the
// line's colors tell (a line inside a block comment that starts on an earlier line can't be told).
function inCode(text, name, lang) {
  if (!lang) return true;
  const word = new RegExp(`(?<![A-Za-z0-9_$])${name.replace(/\$/g, "\\$")}(?![A-Za-z0-9_$])`);
  return highlightLine(text, lang).segs.some((sg) => sg.kind !== "string" && sg.kind !== "comment" && word.test(sg.text));
}

// Asks gopls (gopls-refs.sh) about the name at `line` of `path`, its `nth` place on that line.
async function gopls(pr, name, path, line, mode, nth) {
  if (!NAME.test(name) || ext(path) !== "go") throw new Error(L("Go のファイルではありません", "Not a Go file"));
  const dir = await cloneOf(pr);
  if (!dir) throw new Error(noClone(pr));
  await ensureCommit(dir, pr);
  const r = await exec("sh", [`${appHome()}/mods/pr-review/gopls-refs.sh`, dir, pr.sha, path, String(line ?? 1), name, mode, String(nth)], { timeout: 180000 });
  if (r.code === 2) throw new Error(L("gopls が見つかりません（go install golang.org/x/tools/gopls@latest で入ります）", "gopls not found (go install golang.org/x/tools/gopls@latest installs it)"));
  if (r.code !== 0) throw new Error(`gopls: ${(r.stderr.trim().split("\n").filter(Boolean).slice(-1)[0] || `exit ${r.code}`).slice(0, 200)}`);
  return r;
}

// gopls-refs.sh's lines, "<path>\t<line>\t<text>\t<how>": `how` is "" for a place found directly,
// "rpc <service>" for a call through that service's generated gRPC client (from another service),
// "impl <service>" for the service's own method a call lands in, "gen <service>" for the generated gRPC
// code an RPC is defined in, "impl" alone for an implementation of an interface's method, "iface" for
// that method itself. As `{ path, line, text, via: { kind, service } | null }`.
function placesOf(stdout) {
  return stdout.split("\n").filter(Boolean).map((l) => {
    const cols = l.split("\t");
    const how = cols.length > 3 ? cols.pop() : "";
    const [p, n, ...text] = cols;
    const [kind, service] = how.split(" ");
    return { path: p, line: Number(n), text: text.join("\t"), via: ["rpc", "impl", "gen", "iface"].includes(kind) ? { kind, service: service ?? null } : null };
  }).filter((d) => d.path && d.line);
}

/** Where a Go name is defined, by type, as gopls finds it: `[{ path, line, text, via }]`, empty when
 *  that is outside the repository (the standard library, a module). One place, except for an RPC
 *  defined in a service's generated gRPC code -- the service's method that answers it comes first
 *  (`via.kind` "impl"), the generated definition after ("gen") -- and for a method of an interface --
 *  its implementations first ("impl", the nearest first; no mocks, tests or generated code), the
 *  interface's method after ("iface"). Throws, saying why, when gopls
 *  can't say. `line` (from 1) is where the name is in `path`, `nth` which of its places on that line. */
export async function goplsDefinition(pr, name, path, line, nth = 1) {
  const places = placesOf((await gopls(pr, name, path, line, "def", nth)).stdout);
  const impls = places.filter((d) => d.via?.kind === "impl" && !d.via.service).sort(byNearness(path));
  return impls.length ? [...impls, ...places.filter((d) => d.via?.kind === "iface")] : places;
}

/** Has gopls read the pull request's head commit before the first question about it (goplsHover,
 *  goplsDefinition, goplsReferences): asks about the package clause of Go file `path`, which opens
 *  gopls' session for that commit and loads its code (some seconds for a large module, a tenth of one
 *  after). Nothing without a clone, as those questions can't be asked then. */
export async function warmGo(pr, path) {
  if (ext(path) !== "go" || !(await cloneOf(pr))) return;
  const lines = (await fileAt(pr, path)).split("\n");
  const at = lines.findIndex((l) => /^package\s+\w+/.test(l));
  if (at >= 0) await gopls(pr, /^package\s+(\w+)/.exec(lines[at])[1], path, at + 1, "hover", 1);
}

/** What gopls says of a Go name, as a hover does: `{ code, doc, link }` -- its declaration (Go), its doc
 *  comment (Markdown) and its page on pkg.go.dev (null for code of this repository) -- or null when
 *  it says nothing. The list of a type's methods gopls adds is left out. Throws as goplsDefinition does. */
export async function goplsHover(pr, name, path, line, nth = 1) {
  const text = (await gopls(pr, name, path, line, "hover", nth)).stdout.trim();
  if (!text) return null;
  // gopls' sections, between lines of "---": the declaration first, then the doc comment, the methods
  // (another code block) and the link.
  const parts = text.split(/\n-{3,}\n/).map((s) => s.trim()).filter(Boolean);
  const fence = /^```\w*\n([\s\S]*?)\n```$/;
  const code = fence.exec(parts[0] ?? "")?.[1].replace(/\t/g, "    ") ?? null;
  const link = /^\[[^\]]*\]\((https:[^)]+)\)$/.exec(parts.at(-1) ?? "")?.[1] ?? null;
  const doc = parts.slice(code == null ? 0 : 1).filter((p) => !fence.test(p) && !/^\[[^\]]*\]\(https:[^)]+\)$/.test(p)).join("\n\n");
  return code == null && !doc ? null : { code, doc, link };
}

// At most this many lines of a definition are shown in a hover.
const BLOCK_MAX = 40;

/** A name's definition as code, for a hover where gopls can't say (another language, gopls missing):
 *  where definitions() finds it first, from the comment just above it to where it ends -- a type's or
 *  a constant's braces closed, a function's signature (up to its `{`) -- at most BLOCK_MAX lines.
 *  `{ code, path, line }`, or null when it is nowhere in the repository. */
export async function definitionBlock(pr, name, fromPath, { member = false } = {}) {
  const [d] = await definitions(pr, name, fromPath, { member });
  if (!d) return null;
  const lines = (await fileAt(pr, d.path)).split("\n");
  let from = d.line - 1;
  while (from > 0 && d.line - from < 8 && /^\s*(\/\/|#|\*|\/\*)/.test(lines[from - 1])) from--;
  const head = lines[d.line - 1] ?? "";
  // A function's body is not what a hover is for: its signature, up to the line its `{` opens on.
  const fn = new RegExp(`\\b(func|function|def|fn)\\b|^\\s*(public |private |protected |static |async )*${name.replace(/\$/g, "\\$")}\\s*[(<]`).test(head);
  const out = lines.slice(from, d.line - 1);
  let depth = 0;
  for (let i = d.line - 1; i < lines.length && out.length < BLOCK_MAX; i++) {
    const l = lines[i];
    if (fn && l.includes("{")) { out.push(l.slice(0, l.indexOf("{") + 1) + " … }"); break; }
    out.push(l);
    depth += (l.match(/[{([]/g) ?? []).length - (l.match(/[})\]]/g) ?? []).length;
    if (depth <= 0 && !/[,=(]\s*$/.test(l)) break;
  }
  // Indented as the file is, less what every line shares.
  const indent = Math.min(...out.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)[0].length));
  return { code: out.map((l) => l.slice(indent)).join("\n").replace(/\t/g, "    "), path: d.path, line: d.line };
}

/** Where a Go name is used, by type, as gopls finds it (see gopls-refs.sh): `[{ path, line, text }]`
 *  the nearest first. Throws, saying why, when gopls can't say (not installed, the code doesn't
 *  load). `line` (from 1) is where the name is in `path`; its first line there when it isn't.
 *  `nth`: which of the name's places on that line. */
export async function goplsReferences(pr, name, path, line, nth = 1) {
  const r = await gopls(pr, name, path, line, "refs", nth);
  // A place found twice is listed once, with how it was reached across services when one of the two
  // says so (placesOf).
  const byPlace = new Map();
  for (const d of placesOf(r.stdout)) {
    const key = `${d.path}:${d.line}`;
    if (!byPlace.has(key) || (d.via && !byPlace.get(key).via)) byPlace.set(key, d);
  }
  return [...byPlace.values()].sort(byNearness(path));
}
