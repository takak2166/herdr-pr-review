// The preview of a Markdown file of a pull request, at its head commit, with comments placed on
// what is shown instead of on lines of the diff. It is drawn here, block by block (headings,
// paragraphs, list items, tables, quotes, code); each block knows the lines it came from.
// Pressing a block opens the review's comment box on its lines, as the + of a line does; the
// comments then go out with the review like any other. Only lines in the diff take a comment
// (GitHub's rule), so a part of a changed file that the pull request didn't touch says so.
// Mermaid diagrams (```mermaid blocks) are drawn by Mermaid in headless Chrome (render-mermaid.mjs)
// into SVGs kept under data/pr-review/mermaid/cache/, from the copy of Mermaid in
// data/pr-review/mermaid/mermaid.min.js (installed once from npm; nothing is sent anywhere).

import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { exec, home, appHome, settings, notify } from "herdr";
import * as fs from "fs/promises";
import { fileAt } from "./code.js";
import { L } from "./i18n.js";
import { languageOf, highlightLine, segColors } from "./highlight.js";

const R = { sm: 4, md: 8, lg: 12, full: 9999 };
// Sizes and pointer positions come zoomed by the app's zoom setting; layout lengths are not.
const unzoom = (v) => (v == null ? v : v / (Number(settings().zoom) || 1));

/** "md" for a file the preview can show, else null. */
export function previewKind(file) {
  if (!file || file.deleted) return null;
  if (/\.(md|markdown|mdx)$/i.test(file.path)) return "md";
  return null;
}

// ---- Markdown, as blocks with their lines ------------------------------------------------------

// A fence however far it is indented: one indented 4 or more is a list item's code (after a blank
// line, which ends the item's block here), not an indented code block.
const FENCE = /^(\s*)(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}#{1,6}(\s|$)/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)/;
// The highlight family of a fence's language (```bash, ```ts), by name or file extension; null leaves
// its code to the Markdown text, uncolored.
const FENCE_LANG = { shell: "sh", console: "sh", javascript: "js", typescript: "js", python: "py", golang: "go", protobuf: "proto", rust: "rs" };
const fenceLang = (info) => FENCE_LANG[info.toLowerCase()] ?? languageOf(`.${info}`);
const QUOTE = /^\s{0,3}>/;
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const blank = (s) => s.trim() === "";

/** `[{ start, end, text, indent }]`: the blocks of a Markdown text, lines counted from 1. A list
 *  item is a block of its own (its nesting kept as `indent`), its continuation lines with it. */
export function mdBlocks(source) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  const add = (start, end, text, indent = 0) => blocks.push({ start: start + 1, end: end + 1, text, indent });
  let i = 0;
  // Front matter is shown as it is written.
  if (lines[0]?.trim() === "---") {
    const close = lines.findIndex((l, k) => k > 0 && l.trim() === "---");
    if (close > 0) { add(0, close, "```yaml\n" + lines.slice(1, close).join("\n") + "\n```"); i = close + 1; }
  }
  const startsBlock = (k) => FENCE.test(lines[k]) || HEADING.test(lines[k]) || ITEM.test(lines[k]) || QUOTE.test(lines[k]) || RULE.test(lines[k]) || isTable(k);
  const isTable = (k) => lines[k]?.includes("|") && TABLE_SEP.test(lines[k + 1] ?? "") && lines[k + 1].includes("-");
  while (i < lines.length) {
    const line = lines[i];
    if (blank(line)) { i++; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      const [, pad, mark] = fence;
      let k = i + 1;
      while (k < lines.length && !(lines[k].trim().startsWith(mark[0].repeat(mark.length)) && lines[k].trim().replace(new RegExp(`^\\${mark[0]}+`), "").trim() === "")) k++;
      const end = Math.min(k, lines.length - 1);
      // Its lines lose the fence's own indent (keeping their own under it); the block sits as far in.
      const width = pad.replace(/\t/g, "    ").length;
      const text = lines.slice(i, end + 1).map((l) => l.replace(new RegExp(`^\\s{0,${width}}`), "")).join("\n");
      add(i, end, text + (k >= lines.length ? "\n" + mark : ""), Math.floor(width / 2));
      // In a language the diff colors, its code lines (without the fences) are drawn colored.
      const info = lines[i].trim().slice(mark.length).trim().split(/\s/)[0];
      const lang = fenceLang(info);
      if (lang) blocks.at(-1).code = { lang, info, lines: text.split("\n").slice(1, k < lines.length ? -1 : undefined) };
      i = end + 1;
      continue;
    }
    if (HEADING.test(line) || RULE.test(line)) { add(i, i, line.trim()); i++; continue; }
    if (isTable(i)) {
      let k = i;
      while (k + 1 < lines.length && !blank(lines[k + 1]) && lines[k + 1].includes("|")) k++;
      add(i, k, lines.slice(i, k + 1).join("\n"));
      i = k + 1;
      continue;
    }
    if (QUOTE.test(line)) {
      let k = i;
      while (k + 1 < lines.length && QUOTE.test(lines[k + 1])) k++;
      add(i, k, lines.slice(i, k + 1).join("\n"));
      i = k + 1;
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      // The item's own lines: those after it indented past its marker, up to the next item or a blank line.
      const lead = item[1].replace(/\t/g, "    ").length;
      const body = lead + item[2].length + 1;
      let k = i;
      while (k + 1 < lines.length && !blank(lines[k + 1]) && !ITEM.test(lines[k + 1]) && !startsBlock(k + 1)) k++;
      const text = [line.slice(item[1].length), ...lines.slice(i + 1, k + 1).map((l) => l.replace(new RegExp(`^\\s{0,${body}}`), "  "))].join("\n");
      add(i, k, text, Math.floor(lead / 2));
      i = k + 1;
      continue;
    }
    let k = i;
    while (k + 1 < lines.length && !blank(lines[k + 1]) && !startsBlock(k + 1)) k++;
    // An indented paragraph (a list item's, after a blank line) sits as far in as its first line.
    add(i, k, lines.slice(i, k + 1).map((l) => l.trimStart()).join("\n"), Math.floor(line.match(/^\s*/)[0].replace(/\t/g, "    ").length / 2));
    i = k + 1;
  }
  return blocks;
}

// ---- Mermaid, drawn by Chrome -----------------------------------------------------------------

const MERMAID = "data/pr-review/mermaid";
// Part of each image's name: a change in how diagrams are drawn gets new files (Herdr keeps an image
// it has loaded by its path).
const DRAW_V = 5;
const MERMAID_FENCE = /^\s{0,3}(`{3,}|~{3,})\s*mermaid\b[^\n]*\n([\s\S]*?)\n?\s{0,3}\1\s*$/;

let nodePath = null;
// A node new enough to have WebSocket (22+): mise's newest install, else Homebrew's, else the PATH's.
async function nodeBin() {
  if (nodePath) return nodePath;
  const dir = `${home()}/.local/share/mise/installs/node`;
  const versions = (await fs.exists(dir)) ? (await fs.readdir(dir)).filter((n) => /^\d+\.\d+\.\d+$/.test(n)) : [];
  versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const candidates = [...versions.filter((x) => Number(x.split(".")[0]) >= 22).map((x) => `${dir}/${x}/bin/node`), "/opt/homebrew/bin/node", "/usr/local/bin/node"];
  for (const c of candidates) if (await fs.exists(c)) return (nodePath = c);
  return (nodePath = "node");
}

function hash(text) {
  let a = 5381, b = 52711;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = ((a * 33) ^ c) >>> 0; b = ((b * 31) ^ c) >>> 0; }
  return a.toString(36) + b.toString(36);
}

// Each ```mermaid block of the preview gets `mermaid` (its code) at once, and later `diagram`
// (`{ src, w, h }`) or `diagramError`. Diagrams drawn before come from the cache; the rest are
// drawn together, in one Chrome.
async function drawDiagrams(v, key, cx) {
  const blocks = v.preview.blocks.filter((b) => { const m = MERMAID_FENCE.exec(b.text); if (m) { b.mermaid = m[2]; b.mermaidKey = `${hash(m[2])}-${DRAW_V}`; } return Boolean(m); });
  if (!blocks.length) return;
  const root = `${appHome()}/${MERMAID}`;
  const cache = `${root}/cache`;
  const lib = `${root}/mermaid.min.js`;
  const fill = async () => {
    for (const b of blocks) {
      const meta = await fs.readFile(`${cache}/${b.mermaidKey}.json`, "utf8").catch(() => null);
      if (!meta) continue;
      const size = JSON.parse(meta);
      if (size.error) b.diagramError = size.error;
      else b.diagram = { src: `${MERMAID}/cache/${b.mermaidKey}.svg`, w: size.vw, h: size.vh };
    }
  };
  try {
    if (!(await fs.exists(lib))) throw new Error(L(`Mermaid が入っていません（${MERMAID}/mermaid.min.js）。README の手順で入れてください。`, `Mermaid is not installed (${MERMAID}/mermaid.min.js); see the README.`));
    await fs.mkdir(cache, { recursive: true });
    await fill();
    const jobs = [...new Map(blocks.filter((b) => !b.diagram && !b.diagramError).map((b) => [b.mermaidKey, { key: b.mermaidKey, code: b.mermaid }])).values()];
    if (jobs.length) {
      const list = `${cache}/jobs-${Date.now()}.json`;
      await fs.writeFile(list, JSON.stringify(jobs));
      const r = await exec(await nodeBin(), [`${appHome()}/mods/pr-review/render-mermaid.mjs`, lib, list, cache], { timeout: 120000 });
      await fs.unlink(list).catch(() => {});
      if (r.code !== 0) throw new Error(L(`図を描けませんでした: ${(r.stderr || r.stdout).trim().split("\n")[0]}`, `Could not draw the diagrams: ${(r.stderr || r.stdout).trim().split("\n")[0]}`));
      await fill();
    }
  } catch (e) {
    for (const b of blocks) if (!b.diagram) b.diagramError ??= String(e?.message ?? e);
  }
  if (v.preview?.key === key) cx.notify();
}

// Markdown of the preview whose selected text Cmd+C copies. A TextView here doesn't take the
// keyboard, so Cmd+C would reach the screen (or a terminal) without it: when a selection settles, its
// text is kept as the preview's `copy` and the screen takes the keyboard (main.js copies it).
function mdText(v, id, text) {
  return TextView.markdown(id, text).on_selection_change((s) => {
    if (!v.preview) return;
    v.preview.copy = s?.text || null;
    if (v.preview.copy) v.selFocus.focus();
  });
}

// A fence in a language the diff colors: a bar with its language and a button that copies the code
// (its text can't be selected as the Markdown's can), then its lines colored as in the diff, in the
// code font, scrolling sideways when long.
function codeBlock(t, b, id) {
  const color = segColors(t);
  let state = null;
  const rows = b.code.lines.map((line) => {
    const h = highlightLine(line, b.code.lang, state);
    state = h.state;
    return h_flex().children(line ? h.segs.map((sg) => div().flex_none().when(Boolean(sg.kind), (e) => e.text_color(color[sg.kind])).child(sg.text)) : [div().child(" ")]);
  });
  return v_flex().rounded(R.md).bg(t.surface).border(1).border_color(t.border)
    .child(h_flex().h(26).px(8).items_center().border_b(1).border_color(t.border).text_size(11).text_color(t.dim)
      .child(div().flex_1().child(b.code.info))
      .child(div().id(`${id}-copy`).px(6).h(18).flex().items_center().rounded(R.sm).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(L("コードをコピー", "Copy the code"))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          cx.write_to_clipboard(b.code.lines.join("\n"));
          notify({ title: L("コピーしました", "Copied"), body: L(`${b.code.lines.length} 行`, `${b.code.lines.length} lines`), level: "info", timeout: 2000 });
        })
        .child(L("コピー", "Copy"))))
    .child(div().id(`${id}-x`).overflow_x_scroll().px(12).py(10).font_family(settings().font_family ?? "JetBrains Mono").text_size(12.5)
      .child(v_flex().children(rows)));
}

// A Mermaid block: the diagram on white (shrunk to the room there is), or its code with why it
// isn't drawn (yet).
function diagram(v, t, b, id, room) {
  if (b.diagram) {
    const s = Math.min(1, Math.max(200, room) / b.diagram.w);
    // A press on the diagram enlarges it (pressing around it still picks the block for a comment).
    const w = b.diagram.w * s, h = b.diagram.h * s;
    return h_flex().items_start().child(div().id(`${id}-img`).relative().flex_none().w(w + 16).h(h + 16).p(8).rounded(R.md).bg("#ffffff").cursor_pointer()
      .tooltip(L("クリックで拡大", "Click to enlarge"))
      .on_click((_e, cx) => { cx.stop_propagation(); v.preview.zoom = { block: b, scale: 2 }; cx.notify(); })
      .child(image(b.diagram.src).flex_none().w(w).h(h))
      .child(div().absolute().top(6).right(6).size(22).flex().items_center().justify_center().rounded(R.sm).bg(t.background + "cc")
        .child(svg("mods/pr-review/icons/zoom-in.svg").size(14).text_color(t.muted))));
  }
  return v_flex().gap(4)
    .child(div().text_size(11).text_color(b.diagramError ? t.blocked : t.dim).child(b.diagramError ? L(`Mermaid の図を描けませんでした: ${b.diagramError}`, `Could not draw the Mermaid diagram: ${b.diagramError}`) : L("Mermaid の図を描いています…", "Drawing the Mermaid diagram…")))
    .child(mdText(v, id, b.text));
}

// An enlarged diagram over the preview, at 1x to 4x its size (an SVG, so it stays sharp), moved
// about by dragging it (or scrolling). Herdr draws an SVG into one texture, so the sizes that would make it wider or taller
// than MAX_SIDE are not offered. It closes with 閉じる; "コメント" picks its block.
const ZOOMS = [1, 1.5, 2, 3, 4];
const MAX_SIDE = 3600;
export function zoomView(v, t) {
  const p = v.preview, z = p.zoom, d = z.block.diagram;
  const fits = (n) => n === 1 || Math.max(d.w, d.h) * n <= MAX_SIDE;
  if (!fits(z.scale)) z.scale = ZOOMS.filter(fits).pop();
  z.x ??= 24; z.y ??= 24;
  const cardW = d.w * z.scale + 32, cardH = d.h * z.scale + 32;
  // The card can be dragged (or scrolled) about, but not out of sight: an edge stops 24px inside.
  const clamp = () => {
    const aw = z.areaW ?? cardW + 48, ah = z.areaH ?? cardH + 48;
    z.x = Math.min(24, Math.max(Math.min(24, aw - cardW - 24), z.x));
    z.y = Math.min(24, Math.max(Math.min(24, ah - cardH - 24), z.y));
  };
  clamp();
  // Another size keeps the middle of the view where it is.
  const rescale = (n) => {
    const mx = (z.areaW ?? 0) / 2, my = (z.areaH ?? 0) / 2, k = n / z.scale;
    z.x = mx - (mx - z.x) * k; z.y = my - (my - z.y) * k;
    z.scale = n;
  };
  const close = () => { p.zoom = null; };
  const button = (id, label, on, act, tip) => div().id(id).flex_none().px(8).h(24).flex().items_center().rounded(R.sm).text_size(12)
    .bg(on ? t.selected : t.surface).text_color(on ? t.foreground : t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
    .when(Boolean(tip), (el) => el.tooltip(tip)).on_click((_e, cx) => { cx.stop_propagation(); act(); cx.notify(); }).child(label);
  // Where one row doesn't hold it all, the sizes and how to move it go under the rest: closing stays in its corner.
  const narrow = (v.previewPaneW ?? 900) < 640;
  const hint = div().min_w(0).truncate().text_size(11).text_color(t.dim).child(L("ドラッグで移動", "Drag to move"));
  const sizes = h_flex().flex_none().gap(narrow ? 2 : 4).children(ZOOMS.filter(fits).map((n) => button(`pv-zoom-${n}`, `${n}×`, z.scale === n, () => rescale(n))));
  return v_flex().id("pv-zoom").absolute().inset_0().bg(t.background)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(v_flex().flex_none().px(narrow ? 8 : 12).border_b(1).border_color(t.border)
      .child(h_flex().h(35).gap(4).items_center()
        .child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(`${lineLabel(z.block.start, z.block.end)} · Mermaid`))
        .when(!narrow, (el) => el.child(hint.pl(12)))
        .child(div().flex_1())
        .when(!narrow, (el) => el.child(sizes).child(div().w(8)))
        .child(button("pv-zoom-comment", L("この図にコメント", "Comment on this diagram"), false, () => { const b = z.block; close(); pick(v, b.start, b.end, lineLabel(b.start, b.end)); }))
        .child(button("pv-zoom-close", L("閉じる", "Close"), false, close, L("拡大をやめる", "Stop enlarging"))))
      .when(narrow, (el) => el.child(h_flex().pb(6).gap(4).items_center().justify_between().child(hint).child(sizes))))
    .child(div().id("pv-zoom-area").flex_1().min_h(0).relative().overflow_hidden()
      .when(Boolean(z.drag), (el) => el.cursor_grabbing()).when(!z.drag, (el) => el.cursor_grab())
      .on_size_change((size, cx) => { z.areaW = unzoom(size.width); z.areaH = unzoom(size.height); cx.notify(); })
      .on_mouse_down("left", (e, cx) => { z.drag = { x: unzoom(e.position.x), y: unzoom(e.position.y), ox: z.x, oy: z.y }; cx.notify(); })
      .on_mouse_move((e, cx) => {
        if (!z.drag) return;
        z.x = z.drag.ox + (unzoom(e.position.x) - z.drag.x);
        z.y = z.drag.oy + (unzoom(e.position.y) - z.drag.y);
        clamp();
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => { if (z.drag) { z.drag = null; cx.notify(); } })
      .on_scroll_wheel((e, cx) => { z.x += unzoom(e.delta?.x ?? 0); z.y += unzoom(e.delta?.y ?? 0); clamp(); cx.notify(); })
      .child(div().id("pv-zoom-img").absolute().left(z.x).top(z.y).w(cardW).h(cardH).p(16).rounded(R.md).bg("#ffffff")
        .child(image(d.src).flex_none().w(d.w * z.scale).h(d.h * z.scale))));
}

// ---- state -------------------------------------------------------------------------------------

/** Loads the preview of the file shown, when the view is the preview and it shows another file
 *  (or another commit, or another width). Called on every draw; does nothing when it is up to date. */
export function ensurePreview(v, cx) {
  if (v.view !== "preview" || !v.picked) return;
  const file = v.current();
  const kind = previewKind(file);
  if (!kind) { v.view = "diff"; return; }
  const key = `${v.picked.url}|${v.picked.sha}|${file.path}`;
  if (v.preview?.key === key) return;
  const pr = v.picked;
  v.preview = { key, path: file.path, kind, busy: true, error: null, sel: null, hover: null, note: null };
  cx.spawn(async (cx) => {
    const still = () => v.preview?.key === key;
    try {
      const text = await fileAt(pr, file.path);
      if (!still()) return;
      v.preview.blocks = mdBlocks(text);
      drawDiagrams(v, key, cx);
    } catch (e) {
      if (still()) v.preview.error = String(e?.message ?? e);
    }
    if (still()) { v.preview.busy = false; cx.notify(); }
  });
}

/** Between the diff and the preview of the file shown. The search is over the diff's lines: it closes with them. */
export function togglePreview(v) {
  v.view = v.view === "preview" ? "diff" : "preview";
  if (v.view === "diff") v.preview = null;
  else if (v.findOpen) v.closeFind();
}

// The comments of the file shown on the head side: GitHub's, thread by thread, and your drafts.
function commentsHere(v) {
  const path = v.preview?.path;
  const threads = (v.detail?.threads ?? []).filter((c) => !c.outdated && c.path === path && c.side === "RIGHT" && c.line != null);
  const roots = new Map();
  for (const c of threads) { const root = c.reply ?? c.id; if (!roots.has(root)) roots.set(root, []); roots.get(root).push(c); }
  const items = [...roots.entries()].map(([root, list]) => ({ kind: "thread", root, line: list[0].line, start: list[0].line, list }));
  v.draftsOf().forEach((d, index) => {
    if (d.reply) { const it = items.find((x) => x.root === d.reply); if (it) (it.drafts ??= []).push({ d, index }); return; }
    if (d.path === path && d.side === "RIGHT" && v.anchored(d)) items.push({ kind: "draft", line: d.line, start: d.startLine ?? d.line, d, index });
  });
  return items.sort((a, b) => a.line - b.line);
}

// The file's threads on lines the diff no longer has (outdated), by the line they were on, with your
// unsent replies to them.
function outdatedHere(v) {
  const path = v.preview?.path;
  const roots = new Map();
  for (const c of (v.detail?.threads ?? []).filter((x) => (x.outdated || x.whole) && x.path === path)) {
    const root = c.reply ?? c.id;
    if (!roots.has(root)) roots.set(root, []);
    roots.get(root).push(c);
  }
  const items = [...roots.entries()].map(([root, list]) => ({ kind: "thread", old: true, root, line: list[0].line, start: list[0].line, list }));
  v.draftsOf().forEach((d, index) => { const it = d.reply && items.find((x) => x.root === d.reply); if (it) (it.drafts ??= []).push({ d, index }); });
  return items.sort((a, b) => a.line - b.line);
}

// The lines of the diff a comment on `start`..`end` of the head file can sit on: all of them when
// they are one stretch of one hunk, else the first one in the diff; null when none is.
function target(v, start, end) {
  const file = v.current();
  const rows = (file?.rows ?? []).filter((r) => r.side === "RIGHT" && r.line >= start && r.line <= end && (r.kind === "+" || r.kind === " "));
  if (!rows.length) return null;
  const first = rows[0], last = rows[rows.length - 1];
  const whole = rows.length === last.line - first.line + 1 && v.hunkOf(first) === v.hunkOf(last);
  return whole && last.line > first.line ? { startLine: first.line, line: last.line } : { startLine: null, line: first.line };
}

// A block was pressed: the comment box opens on its lines (what is written so far stays).
function pick(v, start, end, label) {
  const p = v.preview;
  p.sel = { start, end, at: p.at };
  p.at = null;
  const to = target(v, start, end);
  if (!to) {
    p.note = L(`${label} は差分に含まれていない（この PR で変わっていない）行なので、コメントできません。`, `${label} is not in the diff (this pull request didn't change it), so it can't take a comment.`);
    return;
  }
  p.note = null;
  // A new comment being written moves to the block pressed, its text with it; a reply or a draft being
  // rewritten is kept as a draft (keepUnsent), a comment on GitHub being rewritten is let go, and the box starts empty.
  const keep = v.compose && v.compose.index == null && !v.compose.reply && !v.compose.edit;
  const initial = keep ? v.compose.initial ?? "" : "";
  if (!keep) v.keepUnsent();
  v.composeNote = null;
  v.compose = { path: p.path, line: to.line, side: "RIGHT", index: null, reply: null, to: null, startLine: to.startLine, initial };
  if (!keep) v.editor.set_value("");
  v.editor.focus();
}

/** What line `n` of the file shows, pressed: the block holding it. */
export function pickLine(v, n) {
  const p = v.preview;
  if (!p || p.busy || !n) return;
  const b = p.blocks?.find((x) => n >= x.start && n <= x.end);
  if (b) pick(v, b.start, b.end, lineLabel(b.start, b.end));
}

const lineLabel = (start, end) => (end > start ? `L${start}–${end}` : `L${start}`);
/** Someone's round picture (a file under the app's home). */
export const avatar = (path, size) => image(path).size(size).flex_none().rounded(R.full);
/** The line an outdated comment was written on (the diff and the preview no longer have it); none: it is on the whole file. */
export const oldLine = (n) => (n == null ? L("ファイル全体", "The whole file") : L(`古い行 L${n}`, `Outdated L${n}`));

// ---- drawing -----------------------------------------------------------------------------------

// Where the document and its comments don't fit side by side (320 each), as beside an open thread, the comments go under it.
const listUnder = (v) => (v.previewW ?? 800) < 640;

/** What an enlarged diagram is laid over: the document (`doc`); its comments too where they are under it (`pv`); and the
 *  files' list where that is over both (`panes`, which the screen's middle draws). The document alone has no height for it
 *  there. What is under it isn't drawn: its tips would come up over the diagram, and the wheel would scroll it as well. */
export const zoomOver = (v) => (v.view !== "preview" || !v.preview?.zoom ? null : v.filesOver() ? "panes" : listUnder(v) ? "pv" : "doc");

/** The preview pane: what the file shows on the left, its comments on the right, or under it. */
export function previewPane(v, t) {
  const p = v.preview;
  const items = p ? commentsHere(v) : [];
  const under = listUnder(v), zoomed = zoomOver(v);
  return div().id("pv").flex().flex_1().min_h(0).min_w(0).when(!under, (el) => el.flex_row()).when(under, (el) => el.flex_col())
    .on_size_change((size, cx) => { v.previewW = unzoom(size.width); if (listUnder(v) !== under) cx.notify(); })
    .on_mouse_move((e) => { if (p) p.paneBox = e.bounds; })
    // Over its comments, it starts from the hint and some five lines, which a list with no comments leaves it.
    .child(v_flex().flex_1().when(under, (el) => el.flex_basis(150)).min_w(0).min_h(0).when(zoomed === "pv", (el) => el.invisible())
      .child(toolbar(v, t))
      .child(div().id("pv-pane").flex_1().min_h(0).relative()
        // Where in the document the pointer was pressed (`pick`).
        .on_mouse_down("left", (e) => { if (p) p.at = v.previewScroll.offset().y + unzoom(e.local_position?.y ?? 0); })
        .on_size_change((size, cx) => {
          const w = unzoom(size.width), h = unzoom(size.height), other = Math.abs((v.previewPaneW ?? 0) - w) >= 8;
          if (other) { v.previewPaneW = w; if (p?.sel) p.sel.at = null; cx.notify(); }
          // The comment box opened under it: the block it is on stays in sight. One higher than the pane would go to its start
          // instead: there the line pressed stays (mdView's last child), and for a reply nothing moves. A frame later: by then
          // the block has told its height.
          const line = v.compose?.line, k = p?.sel && line >= p.sel.start && line <= p.sel.end ? p.blocks.findIndex((b) => b.end >= line) : -1;
          if (k >= 0) cx.timer.after(20, (cx) => {
            const item = other || !(p.blocks[k].h > h) ? k : p.sel?.at != null ? p.blocks.length : -1;
            if (item >= 0) { v.previewScroll.scroll_to_item(item); cx.notify(); }
          });
        })
        .when(!p || p.busy, (el) => el.child(div().p(16).text_size(12).text_color(t.dim).child(L("読み込み中…", "Loading…"))))
        .when(Boolean(p?.error), (el) => el.child(div().p(16).text_size(12).text_color(t.blocked).child(p.error)))
        .when(Boolean(p && !p.busy && !p.error), (el) => el.child(mdView(v, t, items).when(zoomed === "doc", (md) => md.invisible())))
        .when(zoomed === "doc", (el) => el.child(zoomView(v, t)))))
    .child(commentList(v, t, items, p ? outdatedHere(v) : [], under).when(zoomed === "pv", (el) => el.invisible()))
    .when(zoomed === "pv", (el) => el.child(zoomView(v, t)))
    // Over the comments too: beside or under the document, they would hide the end of it.
    .when(Boolean(p?.oldAt && !p.zoom), (el) => el.child(oldCard(t, p.oldAt)));
}

function toolbar(v, t) {
  const p = v.preview;
  // Why a block can't take a comment goes under the hint where there is no room beside it.
  return h_flex().min_h(30).flex_none().px(8).py(4).gap(4).items_center().flex_wrap().border_b(1).border_color(t.border).text_size(12)
    .child(div().flex_none().text_size(11).text_color(t.dim).child(L("ブロックを押すと、その行にコメントできます", "Press a block to comment on its lines")))
    .when(Boolean(p?.note), (el) => el.child(div().min_w(0).max_w(520).ml_auto().text_size(11).text_color(t.blocked).child(p.note)));
}

function hasComment(items, start, end) {
  return items.filter((it) => it.line >= start && it.start <= end);
}

// What the pull request did to the head file's lines, from the diff: `added` (the lines it added),
// `changed` (those it rewrote: an added line taking the place of a deleted one, with that line's old
// text) and `removed` (the old text of the lines it deleted just before each line; past the end, at
// the line after the last). And `groups`, each stretch of deleted lines and the added lines after them
// as the diff has them (`dels`, `adds`), at the first added line, or where the deleted ones were.
function changes(v) {
  const added = new Set(), changed = new Map(), removed = new Map(), groups = [];
  let pending = [], next = 1, group = null;
  const flush = () => { if (pending.length) removed.set(next, [...(removed.get(next) ?? []), ...pending]); pending = []; };
  const close = () => { if (group) group.at ??= next; group = null; };
  for (const r of v.current()?.rows ?? []) {
    if (r.kind === "@") { flush(); close(); const m = /\+(\d+)/.exec(r.text); if (m) next = Math.max(1, +m[1]); continue; }
    if (r.kind === "-") {
      pending.push(r.text);
      if (!group || group.adds.length) { group = { at: null, dels: [], adds: [] }; groups.push(group); }
      group.dels.push(r.text);
      continue;
    }
    if (r.side !== "RIGHT") continue;
    if (r.kind === "+") {
      if (pending.length) changed.set(r.line, pending.shift()); else added.add(r.line);
      if (!group) { group = { at: null, dels: [], adds: [] }; groups.push(group); }
      group.at ??= r.line;
      group.adds.push(r.text);
      next = r.line + 1;
      continue;
    }
    next = r.line;
    flush();
    close();
    next = r.line + 1;
  }
  flush();
  close();
  return { added, changed, removed, groups };
}

// Where two versions of a line differ, word by word (a word: letters and digits; any other character
// on its own, so Japanese goes character by character): `[before, after]`, each pieces `{ text, hit }`,
// `hit` on what the other line doesn't have. Lines too long to compare come back without hits.
const TOKEN = /[\p{L}\p{N}_]+|\s+|./gsu;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
function tokens(line) {
  // A run of Japanese is split into its characters: a word there has no spaces around it.
  return (line.match(TOKEN) ?? []).flatMap((w) => (CJK.test(w) ? [...w] : [w]));
}
function wordDiff(a, b) {
  const x = tokens(a), y = tokens(b);
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const xm = x.slice(s, x.length - e), ym = y.slice(s, y.length - e);
  const plain = (list) => [{ text: list.join(""), hit: false }];
  if (xm.length * ym.length > 200000) return [plain(x), plain(y)];
  // The longest common run of tokens in the middle (LCS); what isn't in it was changed.
  const n = xm.length, m = ym.length, dp = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    dp[i * (m + 1) + j] = xm[i] === ym[j] ? dp[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1]);
  const hx = new Array(n).fill(true), hy = new Array(m).fill(true);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (xm[i] === ym[j]) { hx[i++] = false; hy[j++] = false; }
    else if (dp[(i + 1) * (m + 1) + j] >= dp[i * (m + 1) + j + 1]) i++;
    else j++;
  }
  const pieces = (list, hits) => {
    const out = [];
    list.forEach((text, k) => {
      const hit = k >= s && k < list.length - e && hits[k - s];
      if (out.length && out.at(-1).hit === hit) out.at(-1).text += text; else out.push({ text, hit });
    });
    return out;
  };
  return [pieces(x, hx), pieces(y, hy)];
}

// A block's bar at the left: its lines top to bottom, each an equal part, green when added, blue when
// rewritten, and a short red mark where lines were deleted among them (or since the block before).
// Nothing when none changed.
function changeBar(t, ch, b, from, last) {
  const parts = [];
  for (let n = from; n <= b.end; n++) {
    if (ch.removed.has(n)) parts.push("-");
    if (n >= b.start) parts.push(ch.added.has(n) ? "+" : ch.changed.has(n) ? "~" : " ");
  }
  // The last block also takes what was deleted after it, to the end of the file.
  if (last && [...ch.removed.keys()].some((n) => n > b.end)) parts.push("-");
  if (!parts.some((x) => x !== " ")) return null;
  return v_flex().absolute().left(-12).top(2).bottom(2).w(3)
    .children(parts.map((x) => x === "-" ? div().flex_none().h(3).bg(t.ansi1) : div().flex_1().min_h(1).when(x !== " ", (el) => el.bg(x === "+" ? t.ansi2 : t.ansi4))));
}

// The bar of a block with old lines, in a lane wider than it in the gutter: the pointer on the lane shows
// the old lines (oldCard) beside the block. A press there stays there (it doesn't pick the block).
const LANE = 20;
function barHover(v, t, bar, k, old) {
  const p = v.preview;
  const on = p.oldAt?.k === k;
  return div().id(`pvbar-${k}`).absolute().left(-LANE).top(0).bottom(0).w(LANE - 4).rounded(R.sm)
    .when(on, (el) => el.bg(t.hover))
    .on_mouse_move((e, cx) => {
      if (!p.paneBox || (on && p.oldAt.block.y === e.bounds.y)) return;
      // The card goes by the block's box: the lane's, moved right by the lane.
      p.oldAt = { k, groups: old, block: { ...e.bounds, x: e.bounds.x + LANE * (Number(settings().zoom) || 1) }, pane: p.paneBox };
      cx.notify();
    })
    .on_hover((hovered, cx) => { if (!hovered && p.oldAt?.k === k) { p.oldAt = null; cx.notify(); } })
    .on_click((_e, cx) => cx.stop_propagation())
    .child(bar.left(LANE - 12));
}

// The diff's groups in a block (those since the block before; the last block also takes those after
// it), when one of them deleted a line: what the card shows. Else none.
function blockGroups(ch, b, from, last) {
  const list = ch.groups.filter((g) => g.at >= from && (g.at <= b.end || last));
  return list.some((g) => g.dels.length) ? list : [];
}

// What the pointer on a rewritten block's bar shows: the block's changes as the diff has them, the
// lines before (red) over the lines after (green), and in a rewritten line the words that changed
// marked brighter. Under the block; over it when the block is low in the pane, or the pane so low that what stands under it
// would hide the card. `at` is the block's box and the pane's, as the pointer last reported them. The card has no
// handlers, so the pointer goes through it to the blocks below and their hovers.
const CARD_MAX = 40;
function oldCard(t, at) {
  const { groups, block: b, pane } = at;
  const left = Math.max(8, unzoom(b.x - pane.x)), top = unzoom(b.y - pane.y), bottom = unzoom(b.y + b.height - pane.y), h = unzoom(pane.height);
  // Each line its pieces; a rewritten one (a deleted line and the added one in its place) is compared.
  const rows = [];
  groups.forEach((g, k) => {
    const pairs = g.dels.map((d, i) => (i < g.adds.length ? wordDiff(d, g.adds[i]) : null));
    if (k > 0) rows.push(null);
    g.dels.forEach((d, i) => rows.push({ sign: "−", color: t.ansi1, pieces: pairs[i]?.[0] ?? [{ text: d, hit: false }] }));
    g.adds.forEach((a, i) => rows.push({ sign: "+", color: t.ansi2, pieces: pairs[i]?.[1] ?? [{ text: a, hit: false }] }));
  });
  const shown = rows.slice(0, CARD_MAX);
  // Pieces broken into words, so a long line wraps between them.
  const line = (r) => h_flex().flex_1().min_w(0).flex_wrap().pr(6)
    .children(r.pieces.flatMap((pc) => tokens(pc.text).map((w) => div().flex_none().when(pc.hit, (el) => el.bg(r.color + "66").rounded(2)).child(w))));
  const card = v_flex().absolute().left(left).w(Math.min(640, unzoom(pane.width) - left - 8)).p(8).gap(6).rounded(R.md).border(1).border_color(t.border).bg(t.popover).shadow_md()
    .child(div().text_size(11).text_color(t.dim).child(L("変更前と変更後", "Before and after")))
    .child(v_flex().rounded(R.sm).overflow_hidden().font_family(settings().font_family ?? "JetBrains Mono").text_size(12).text_color(t.foreground)
      .children(shown.map((r) => (r ? h_flex().items_start().bg(r.color + "1f")
        .child(div().flex_none().w(16).text_color(r.color).child(r.sign))
        .child(r.pieces.some((pc) => pc.text) ? line(r) : div().child(" "))
        : div().h(1).my(3).bg(t.border)))))
    .when(rows.length > CARD_MAX, (el) => el.child(div().text_size(11).text_color(t.dim).child(L(`ほか ${rows.length - CARD_MAX} 行`, `${rows.length - CARD_MAX} more lines`))));
  return bottom < h / 2 && h - bottom >= Math.min(240, unzoom(b.y)) ? card.top(bottom + 4) : card.bottom(h - top + 4);
}

function mdView(v, t, items) {
  const p = v.preview;
  const ch = changes(v);
  // How wide a diagram may be: a block's width without what is around the diagram in it.
  const room = Math.min(920, (v.previewPaneW ?? 900) - 56) - 62;
  // The blocks are the scroll area's own children, so a comment's block can be scrolled to (reveal).
  return v_flex().id("pv-md").size_full().overflow_y_scroll().track_scroll(v.previewScroll).px(28).py(20).gap(2).text_size(14).text_color(t.foreground)
      // Scrolling moves the blocks from under the card: it goes until the pointer moves again.
      .on_scroll_wheel((_e, cx) => { if (p.oldAt) { p.oldAt = null; cx.notify(); } })
      .children(p.blocks.map((b, k) => {
        const on = p.sel && p.sel.start === b.start && p.sel.end === b.end;
        const here = hasComment(items, b.start, b.end);
        const from = k === 0 ? 1 : p.blocks[k - 1].end + 1, last = k === p.blocks.length - 1;
        const bar = changeBar(t, ch, b, from, last);
        const old = bar ? blockGroups(ch, b, from, last) : [];
        return div().id(`pvb-${k}`).flex_none().max_w(920).relative().pl(8 + b.indent * 20).pr(36).py(4).rounded(R.sm).border(1)
          .border_color(on ? t.accent : "#00000000").when(on, (el) => el.bg(t.accent + "14"))
          .when(p.sel?.start >= b.start && p.sel.start <= b.end, (el) => el.on_size_change((size) => { b.h = unzoom(size.height); }))
          .cursor_pointer().hover((s) => s.border_color(t.input))
          .tooltip(`${lineLabel(b.start, b.end)} ${L("にコメント", "· comment")}`)
          .on_click((_e, cx) => { pick(v, b.start, b.end, lineLabel(b.start, b.end)); cx.notify(); })
          .child(b.mermaid != null ? diagram(v, t, b, `pvmd-${p.key}-${k}`, room - b.indent * 20) : b.code ? codeBlock(t, b, `pvcode-${p.key}-${k}`) : mdText(v, `pvmd-${p.key}-${k}`, b.text))
          .when(here.length > 0, (el) => el.child(pin(t, here, 6, 4)))
          .when(Boolean(bar) && !old.length, (el) => el.child(bar))
          .when(old.length > 0, (el) => el.child(barHover(v, t, bar, k, old)));
      }))
      // The line pressed, for the pane to keep in sight (`pv-pane`).
      .when(p.sel?.at != null, (el) => el.child(div().absolute().top(p.sel.at - 20).w(1).h(40)));
}

// Brings the block holding line `n` to the top of the preview. A block can only be asked for with the
// least scrolling, so the last one is shown first and, a frame later, that one: from below, it stops at the top.
function reveal(v, n, cx) {
  const p = v.preview, blocks = p?.blocks ?? [];
  const k = blocks.findIndex((b) => b.end >= n);
  if (k < 0) return;
  const key = p.key;
  v.previewScroll.scroll_to_item(blocks.length - 1);
  cx.timer.after(50, (cx) => {
    if (v.preview?.key !== key) return;
    v.previewScroll.scroll_to_item(k);
    cx.notify();
  });
}

// A count of the comments on something, orange when GitHub has one, gray for drafts only.
function pin(t, here, top, right) {
  const live = here.some((it) => it.kind === "thread");
  return div().absolute().top(top).right(right).h(20).min_w(20).px(6).flex().items_center().justify_center().rounded(R.full)
    .bg(live ? t.ansi3 : t.muted).text_size(11).font_bold().text_color(t.background).child(String(here.length));
}

// The comments of the file, in line order: GitHub's threads (with a reply button) and your drafts
// (with an edit button). Those on what is selected stand out; a press selects their place.
function commentList(v, t, items, old, under) {
  const p = v.preview;
  const md = (id, text) => div().text_size(12).text_color(t.foreground).child(mdText(v, id, text.length > 1500 ? `${text.slice(0, 1500)}…` : text));
  const small = (id, label, act) => div().id(id).flex_none().px(8).h(20).flex().items_center().rounded(R.sm).border(1).border_color(t.border).text_size(11).text_color(t.muted)
    .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { cx.stop_propagation(); act(cx); cx.notify(); }).child(label);
  // A comment of yours: Edit opens it in the comment box, Delete asks once more before deleting it.
  // (The button keeps its place and width, so that Edit is never where the second press deletes: the heading says the rest.)
  const own = (c) => {
    if (!v.deletable({ kind: "thread", comment: c })) return [];
    const armed = v.deleteArmed === c.id, busy = v.deleting === c.id;
    return [small(`pv-cedit-${c.id}`, L("編集", "Edit"), () => v.startEdit(c)),
      small(`pv-cdel-${c.id}`, busy ? L("削除中", "Deleting") : armed ? L("もう一度", "Again") : L("削除", "Delete"), (cx) => v.deletePressed(c, cx)).w(50).px(0).justify_center()
        .text_color(armed ? t.background : t.ansi1).when(armed, (el) => el.bg(t.ansi1).border_color(t.ansi1))];
  };
  // A comment pressed: its lines are selected and the preview goes to them.
  const select = (it, cx) => { p.sel = { start: it.start, end: it.line }; reveal(v, it.start, cx); };
  const draftRow = ({ d, index }, key) => v_flex().gap(4).pl(8).border_l(2).border_color(t.muted)
    .child(h_flex().gap(6).items_center()
      .child(div().flex_none().px(6).rounded(R.sm).bg(t.muted + "33").text_size(10).text_color(t.muted).child(L("下書き", "Draft")))
      .child(div().flex_1())
      .child(small(`pv-edit-${key}`, L("編集", "Edit"), () => v.startDraft({ path: d.path, line: d.line, side: d.side }, index))))
    .child(md(`pv-d-${key}`, d.body));
  // One comment or thread. One on an outdated line has no place in the preview: it says the line it was
  // on and isn't selected by a press (a reply still goes to it).
  const card = (it, key) => {
    const on = !it.old && p?.sel && it.line >= p.sel.start && it.start <= p.sel.end;
    const card = v_flex().id(`pv-c-${key}`).gap(6).p(8).rounded(R.md).border(1).border_color(on ? t.accent : t.border).bg(t.background)
      .when(!it.old, (el) => el.cursor_pointer().hover((s) => s.border_color(t.input)).on_click((_e, cx) => { select(it, cx); cx.notify(); }))
      .child(div().text_size(11).text_color(t.dim).child(it.old ? oldLine(it.line) : lineLabel(it.start, it.line)));
    if (it.kind === "draft") return card.child(draftRow(it, key));
    // A resolved thread is folded to one line until opened (a draft reply keeps it open).
    if (it.list[0].resolved) {
      const open = v.openResolved.has(it.root) || Boolean(it.drafts?.length);
      const users = [...new Set(it.list.map((c) => `@${c.user}`))].join(", ");
      card.child(h_flex().id(`pv-res-${key}`).gap(6).items_center().text_size(11).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); v.toggleResolved(it.root); cx.notify(); })
        .child(svg(`mods/pr-review/icons/${open ? "chevron-down" : "chevron-right"}.svg`).size(12).flex_none().text_color(t.muted))
        .child(svg("mods/pr-review/icons/check.svg").size(12).flex_none().text_color(t.ansi2))
        .child(div().flex_none().font_bold().child(L("解決済み", "Resolved")))
        .children(v.avatarsIn(it.list).map((p) => avatar(p, 14)))
        .child(div().flex_1().min_w(0).truncate().child(`${users} · ${L(`${it.list.length} 件`, `${it.list.length} comment${it.list.length === 1 ? "" : "s"}`)}`))
        .child(div().flex_none().text_color(t.dim).child(open ? L("クリックで閉じる", "click to fold") : L("クリックで開く", "click to open"))));
      if (!open) return card;
    }
    return card
      .children(it.list.map((c, j) => v_flex().gap(2).when(j > 0, (el) => el.pl(8))
        .child(h_flex().gap(6).items_center().when(v.deleteArmed === c.id, (el) => el.items_start()).children(v.avatarsIn([c]).map((p) => avatar(p, 16)))
          .child(v.deleteArmed === c.id ? div().flex_1().min_w(0).text_size(11).font_medium().text_color(t.ansi1).child(L("削除すると戻せません", "Deletes it for good"))
            : div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(t.muted).child(`@${c.user}`))
          .children(own(c)))
        .child(md(`pv-t-${c.id}`, c.body))))
      .children((it.drafts ?? []).map((x, j) => draftRow(x, `${key}-${j}`)))
      .child(h_flex().gap(6).child(div().flex_1())
        .when(Boolean(it.list[0].thread), (el) => el.child(small(`pv-resolve-${key}`, v.resolveWord(it.list), (cx) => v.toggleThread(it.list, cx))))
        .child(small(`pv-reply-${key}`, L("返信", "Reply"), () => { const last = it.list[it.list.length - 1]; v.startReply({ comment: last, root: it.root }); })));
  };
  return v_flex().min_h(0).border_color(t.border).bg(t.chrome)
    .when(!under, (el) => el.w(320).flex_none().border_l(1))
    // Under the document: half of the height, or the lines that say there are none. Where the height is short, only their heading
    // stays of those lines, and of the comments while one is written on the document (a reply is to one of them).
    .when(under, (el) => (items.length + old.length ? el.flex_1().flex_basis(150) : el.h(100)).border_t(1))
    .when(under && (!(items.length + old.length) || Boolean(v.compose && !v.compose.reply)), (el) => el.min_h(31).flex_shrink(1000))
    .child(h_flex().h(30).flex_none().px(12).items_center().border_b(1).border_color(t.border).text_size(11).font_medium().text_color(t.dim)
      .child(L(`このファイルのコメント（${items.length}）`, `Comments on this file (${items.length})`)))
    .child(div().id("pv-comments").flex_1().min_h(0).overflow_y_scroll()
      .child(v_flex().p(8).gap(8)
        .when(items.length === 0, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child(L("まだコメントはありません。プレビューのブロックを押すと書けます。", "No comments yet. Press a block in the preview to write one."))))
        .children(items.map((it, k) => card(it, `${k}`)))
        // After them, those on lines the diff no longer has.
        .when(old.length > 0, (el) => el
          .child(v_flex().gap(2).pt(8).px(4).border_t(1).border_color(t.border)
            .child(div().text_size(11).font_medium().text_color(t.muted).child(L(`古い行のコメント（${old.length}）`, `Comments on outdated lines (${old.length})`)))
            .child(div().text_size(11).text_color(t.dim).child(L("今の差分にない行に付いたもの。行番号はコメントしたときのもの", "On lines the diff no longer has; line numbers are from when they were written"))))
          .children(old.map((it, k) => card(it, `o${k}`))))));
}
