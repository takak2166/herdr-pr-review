// A part of a pull request's changes instead of all of them: one commit's, or what changed since your
// last review. Its lines are numbered as they were at the part's own end, which later commits may have
// moved: `line` and `side`, where comments go, are the line's place in the whole diff, and null when it
// has none there any more (as on the rows expand.js shows, nothing can be put on such a line).

import { exec } from "herdr";
import { cloneOf, ensureCommit, noClone } from "./code.js";
import { api, hostOf } from "./github.js";
import { parseDiff } from "./diff.js";
import { L } from "./i18n.js";

// The diff between two commits (`from` may be written "<commit>^"), of `paths` only when given: from the clone when
// there is one, else from GitHub, which compares with where the two parted, so only commits in one line.
async function between(pr, from, to, paths = null) {
  const dir = await cloneOf(pr);
  if (dir) {
    for (const sha of [from.replace("^", ""), to]) await ensureCommit(dir, { sha });
    const r = await exec("git", ["-C", dir, "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "diff", "--no-ext-diff", "--no-color", "-M", from, to, ...(paths ? ["--", ...paths] : [])], { timeout: 60000 });
    if (r.code !== 0) throw new Error(`git diff: ${r.stderr.trim().split("\n")[0]}`);
    return parseDiff(r.stdout);
  }
  const at = `repos/${pr.repo}/compare/${from}...${to}`;
  if ((await api(hostOf(pr.url), [at, "--jq", ".status"])).trim() === "diverged") throw new Error(L(`${noClone(pr)}。履歴が書き換えられた PR の差分を作れません。`, `${noClone(pr)}, so the changes of a rewritten history can't be told.`));
  return parseDiff(await api(hostOf(pr.url), ["-H", "Accept: application/vnd.github.diff", at], 60000));
}

/** The files of a part of the pull request, as parseDiff gives them, and whether they are `cut`. `commit` is one of
 *  prDetail's, null for what changed since your last review; `whole` are the files of the whole diff. A merge, and
 *  what changed since your review, can bring in the base's changes: of those only the pull request's own files are told. */
export async function partFiles(pr, commit, whole) {
  const to = commit?.oid ?? pr.sha, own = new Set(whole.flatMap((f) => (f.renamed ? [f.path, f.from] : [f.path])));
  const { files, cut } = await between(pr, commit ? `${commit.oid}^` : pr.myReview.sha, to, commit && !commit.merge ? null : [...own]);
  const shown = commit && !commit.merge ? files : files.filter((f) => own.has(f.path));
  const later = to === pr.sha ? { files: [] } : await between(pr, to, pr.sha, [...new Set([...own, ...shown.map((f) => f.path)])]);
  for (const f of shown) {
    const after = later.files.find((x) => (x.renamed ? x.from : x.path) === f.path);
    f.at = { sha: to, path: f.path };
    if (after?.renamed) { f.path = after.path; for (const r of f.rows) r.path = after.path; }
    place(f, after, later.cut ? [] : whole.find((x) => x.path === f.path)?.rows ?? []);
  }
  return { files: shown, cut };
}

// Puts each line of `file` where it is in the whole diff (`rows`, the file's there), `after` being what later commits did to the file.
function place(file, after, rows) {
  const lines = new Map(rows.filter((r) => r.side === "RIGHT" && r.line != null).map((r) => [r.line, r.text]));
  const gone = [], come = [];
  for (const r of after?.rows ?? []) { if (r.kind === "-") gone.push(r.line); else if (r.kind === "+") come.push(r.line); }
  let g = 0, c = 0;
  for (const r of file.rows) {
    if (r.line == null) continue;
    let at = null;
    if (r.side === "RIGHT") {
      while (gone[g] < r.line) g++;
      if (gone[g] !== r.line) {
        while (come[c] <= r.line - g + c) c++;
        at = r.line - g + c;
      }
    }
    r.line = at != null && lines.get(at) === r.text ? at : null;
  }
}
