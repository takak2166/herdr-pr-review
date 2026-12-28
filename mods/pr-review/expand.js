// The lines a diff leaves out, around and between its hunks, read from the head commit's file and
// shown as GitHub's expand buttons show them. A hunk's header row (kind "@") knows how many lines
// above it are hidden (`above`), a last row after the file's hunks (`tail`) how many are left below
// (`below`). A shown line is a plain row (`extra`) with no `line` or `side`: GitHub takes comments
// only on lines of the diff. A header with nothing hidden above it any more is `hidden`.

import { fileAt } from "./code.js";
import { untab } from "./diff.js";

/** How many lines one press shows, as GitHub. */
export const STEP = 20;

/** Whether `file` has lines the diff leaves out that its head file can give: one with both sides. */
export const expandable = (file) => !file.added && !file.deleted && file.rows.some((r) => r.kind === "@");

/** Reads `file`'s head lines into `file.full`, adds the row after its last hunk, and shows every gap
 *  of a single line at once: a header in place of one line hides nothing worth hiding. */
export async function readFull(pr, file) {
  // (A part's file is read as it was at the part's end: part.js.)
  const { sha, path } = file.at ?? { sha: pr.sha, path: file.path };
  const lines = (await fileAt({ ...pr, sha }, path)).split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const r of file.rows) {
    const m = r.kind === "@" ? /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(r.text) : null;
    if (m) { r.oldStart = +m[1]; r.newStart = +m[2]; }
  }
  file.full = lines;
  file.rows.push({ kind: "@", tail: true, text: "", path: file.path });
  measure(file);
  for (let k = file.rows.length - 1; k >= 0; k--) {
    const r = file.rows[k];
    if (r.kind === "@" && (r.tail ? r.below : r.above) === 1) reveal(file, k, 1);
  }
}

/** Shows up to `n` hidden lines at header row `at`: those right above its hunk, or for the last row
 *  those right after the last line shown. */
export function reveal(file, at, n) {
  const r = file.rows[at];
  const row = (k, delta) => ({ kind: " ", number: k, old: k + delta, side: null, line: null, text: untab(file.full[k - 1] ?? "") || " ", path: file.path, extra: true });
  if (r.tail) {
    const count = Math.min(n, r.below);
    file.rows.splice(at, 0, ...Array.from({ length: count }, (_, j) => row(r.from + j, r.delta)));
  } else {
    const count = Math.min(n, r.above);
    const delta = r.oldStart - r.newStart;
    r.newStart -= count;
    r.oldStart -= count;
    file.rows.splice(at + 1, 0, ...Array.from({ length: count }, (_, j) => row(r.newStart + j, delta)));
  }
  measure(file);
}

// Counts what each header row hides, from the last head line (and base line) shown before it.
function measure(file) {
  let lastNew = 0, lastOld = 0;
  for (const r of file.rows) {
    if (r.kind === " ") { lastNew = r.number; lastOld = r.old; }
    else if (r.kind === "+") lastNew = r.number;
    else if (r.kind === "-") lastOld = r.number;
    else if (r.kind === "@" && r.tail) { r.from = lastNew + 1; r.delta = lastOld - lastNew; r.below = Math.max(0, file.full.length - lastNew); r.hidden = r.below === 0; }
    else if (r.kind === "@" && r.newStart != null) { r.above = Math.max(0, r.newStart - 1 - lastNew); r.hidden = r.above === 0 && lastNew > 0; }
  }
}
