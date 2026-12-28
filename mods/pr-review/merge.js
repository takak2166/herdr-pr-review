// Merging your own pull requests from the review screen, and running their failed CI again.
//
// The "マージ" pane (side "merge", only on a pull request you opened) says how it would merge and
// what GitHub thinks of it, and merges on a second press, after reading the state again. The method
// is squash where the repository allows it, else merge, else rebase. A pull request in a GitHub stack
// merges with `gh stack merge <number>`: it and every unmerged one below it, all or none. One set on
// another's branch that GitHub doesn't know as a stack isn't merged here (`gh stack link` makes it one).
// The button is only pressable when GitHub says every pull request to merge can merge.
//
// "CI を再実行" runs the failed jobs of the GitHub Actions runs on the head commit again.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, home, notify } from "herdr";
import { api, hostOf, repoUrl } from "./github.js";
import { L } from "./i18n.js";

const METHOD = { squash: () => L("Squash and merge", "Squash and merge"), merge: () => L("Merge commit", "Merge commit"), rebase: () => L("Rebase and merge", "Rebase and merge") };
// GitHub's mergeStateStatus values that it merges: UNSTABLE is a check failing that isn't required.
const MERGEABLE = new Set(["CLEAN", "HAS_HOOKS", "UNSTABLE"]);
const WHY = {
  BLOCKED: () => L("承認か必須のチェックが足りません", "Approvals or required checks are missing"),
  BEHIND: () => L("ベースブランチより古くなっています（更新が必要です）", "Behind its base branch (update it first)"),
  DIRTY: () => L("コンフリクトがあります", "Has conflicts"),
  UNKNOWN: () => L("GitHub がまだ判定中です。少し待って読み直してください", "GitHub is still checking; read again in a moment"),
  DRAFT: () => L("Draft です", "Is a draft"),
};
const FAILED = new Set(["failure", "timed_out", "startup_failure"]);

const FACTS = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed
    pullRequest(number: $number) {
      number title url state isDraft mergeStateStatus
      stack { number entries(first: 50) { nodes { position pullRequest { number title url state isDraft mergeStateStatus } } } }
    }
  }
}`;

/** What merging `pr` takes, read from GitHub now: `{ method, stack: { number, size } | null, set }`,
 *  `set` the pull requests that merge together, bottom first (just this one outside a stack). */
export async function mergeFacts(pr) {
  const [owner, name] = pr.repo.split("/");
  const d = JSON.parse(await api(hostOf(pr.url), ["graphql", "-f", `query=${FACTS}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${pr.number}`])).data.repository;
  const p = d.pullRequest;
  const method = d.squashMergeAllowed ? "squash" : d.mergeCommitAllowed ? "merge" : d.rebaseMergeAllowed ? "rebase" : null;
  const slim = (x) => ({ number: x.number, title: x.title, url: x.url, state: x.state, draft: x.isDraft, mergeState: x.mergeStateStatus });
  if (!p.stack) return { method, stack: null, set: [slim(p)] };
  const entries = [...p.stack.entries.nodes].sort((a, b) => a.position - b.position).map((e) => slim(e.pullRequest));
  const at = entries.findIndex((e) => e.number === p.number);
  return { method, stack: { number: p.stack.number, size: entries.length }, set: entries.slice(0, at + 1).filter((e) => e.state === "OPEN") };
}

/** Why `facts` can't merge now, one line each; none when it can. `stackedOn`: the loaded pull request
 *  whose branch this one is set on, if any. */
export function blockers(facts, stackedOn) {
  if (!facts.method) return [L("このリポジトリは、どのマージ方式も許可されていません", "This repository allows no merge method")];
  if (!facts.stack && stackedOn) {
    return [L(`ベースが #${stackedOn.number} のブランチで、GitHub のスタックになっていません。gh stack link でつなぐと、ここからまとめてマージできます`,
      `Its base is #${stackedOn.number}'s branch, and GitHub doesn't know them as a stack: gh stack link makes one, which merges here`)];
  }
  if (!facts.set.length) return [L("マージするものがありません（もうマージされています）", "Nothing to merge (already merged)")];
  return facts.set.flatMap((p) => p.state !== "OPEN" ? [`#${p.number}: ${p.state === "MERGED" ? L("マージ済みです", "already merged") : L("閉じています", "closed")}`]
    : p.draft ? [`#${p.number}: ${WHY.DRAFT()}`]
    : MERGEABLE.has(p.mergeState) ? [] : [`#${p.number}: ${(WHY[p.mergeState] ?? (() => p.mergeState))()}`]);
}

/** Merges as `facts` says (read just before). Resolves with what `gh` printed last. */
async function merge(pr, facts) {
  let r;
  if (facts.stack) {
    // gh stack learns the repository from the folder it runs in: an empty one whose origin is the
    // repository, kept in the cache, so your own clone (and its branch) is left alone. Given a pull
    // request's number it merges it and the ones below; stack numbers come from the same count as
    // pull requests, so the number can't name another stack.
    const dir = `${home()}/Library/Caches/herdr-pr-review/stack/${hostOf(pr.url)}/${pr.repo}`;
    const made = await exec("sh", ["-c", 'mkdir -p "$1" && cd "$1" && { [ -d .git ] || git init -q; } && { git remote get-url origin >/dev/null 2>&1 || git remote add origin "$2"; }', "sh", dir, `${repoUrl(pr)}.git`]);
    if (made.code !== 0) throw new Error(made.stderr.trim().split("\n")[0] || `exit ${made.code}`);
    r = await exec("gh", ["stack", "merge", String(pr.number), "--yes", `--${facts.method}`], { cwd: dir, timeout: 300000 });
  } else {
    r = await exec("gh", ["pr", "merge", pr.url, `--${facts.method}`], { timeout: 120000 });
  }
  const said = `${r.stdout}\n${r.stderr}`.split("\n").map((s) => s.replace(/\x1b\[[0-9;]*m/g, "").trim()).filter(Boolean);
  if (r.code !== 0) throw new Error(said.slice(-3).join(" / ").slice(0, 300) || `exit ${r.code}`);
  return said.at(-1) ?? "";
}

// ---- the view's side ------------------------------------------------------

/** The pane's facts for `pr`, read again (on opening it, picking another, after merging). */
export function loadMerge(v, pr, cx) {
  v.mergeConfirm = false;
  v.mergeError = null;
  v.mergeOf = { url: pr.url, facts: null, error: null };
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      const facts = await mergeFacts(pr);
      if (v.mergeOf?.url === pr.url) v.mergeOf = { url: pr.url, facts, error: null };
    } catch (e) {
      if (v.mergeOf?.url === pr.url) v.mergeOf = { url: pr.url, facts: null, error: String(e?.message ?? e) };
    }
    cx.notify();
  });
}

/** The merge button: the first press asks, the second reads the state again and merges if it can. */
export function pressMerge(v, pr, cx) {
  if (v.merging) return;
  if (!v.mergeConfirm) { v.mergeConfirm = true; cx.notify(); return; }
  v.merging = true;
  v.mergeError = null;
  cx.notify();
  cx.spawn(async (cx) => {
    // Another pull request may be shown by the time it is done: its pane is left alone.
    const here = () => v.picked?.url === pr.url && v.side === "merge";
    try {
      const facts = await mergeFacts(pr);
      const why = blockers(facts, v.parent.get(pr.url));
      if (why.length) { if (here()) v.mergeOf = { url: pr.url, facts, error: null }; throw new Error(why.join(" / ")); }
      const said = await merge(pr, facts);
      notify({ title: L("マージしました", "Merged"), body: `${pr.repoName} ${facts.set.map((p) => `#${p.number}`).join(" → ")}${said ? `\n${said.slice(0, 160)}` : ""}`, level: "info" });
      v.readLists(cx);
      if (here()) loadMerge(v, pr, cx);
    } catch (e) {
      if (here()) { v.mergeError = String(e?.message ?? e); v.mergeConfirm = false; }
      else notify({ title: L(`#${pr.number} をマージできませんでした`, `Could not merge #${pr.number}`), body: `${pr.repoName}: ${String(e?.message ?? e).slice(0, 200)}`, level: "warning" });
    }
    v.merging = false;
    cx.notify();
  });
}

/** Runs the failed jobs of the head commit's failed GitHub Actions runs again. */
export function rerunCi(v, pr, cx) {
  if (v.rerunning) return;
  v.rerunning = pr.url;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      const out = await api(hostOf(pr.url), [`repos/${pr.repo}/actions/runs?head_sha=${pr.latest ?? pr.sha}&per_page=100`, "--jq", ".workflow_runs[] | {id, name, conclusion}"]);
      const runs = out.split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => FAILED.has(r.conclusion));
      if (!runs.length) {
        notify({ title: L("再実行できる CI がありません", "No CI to run again"), body: L("この commit で失敗した GitHub Actions はありません。ほかの CI のチェックは、その CI で再実行してください。", "No GitHub Actions run failed on this commit. Run other CI's checks again there."), level: "warning" });
      } else {
        for (const r of runs) await api(hostOf(pr.url), ["-X", "POST", `repos/${pr.repo}/actions/runs/${r.id}/rerun-failed-jobs`]);
        notify({ title: L("CI を再実行しました", "CI started again"), body: `${pr.repoName} #${pr.number}: ${runs.map((r) => r.name).join("、")}`, level: "info" });
        v.readLists(cx);
      }
    } catch (e) {
      notify({ title: L("CI を再実行できませんでした", "Could not run CI again"), body: String(e?.message ?? e).slice(0, 200), level: "warning" });
    }
    v.rerunning = null;
    cx.notify();
  });
}

export function mergePane(v, t) {
  const pr = v.picked;
  const m = v.mergeOf?.url === pr.url ? v.mergeOf : null;
  const facts = m?.facts ?? null;
  const why = facts ? blockers(facts, v.parent.get(pr.url)) : [];
  const ready = Boolean(facts) && !why.length;
  const line = (text, color) => div().flex_none().text_color(color ?? t.muted).child(text);
  const stateOf = (p) => p.draft ? ["Draft", t.dim] : MERGEABLE.has(p.mergeState) ? [L("マージ可", "Can merge"), t.ansi2] : [p.mergeState, t.blocked];
  const pressable = ready && !v.merging;
  return v_flex().id("merge-scroll").flex_1().min_h(0).p(12).gap(8).overflow_y_scrollbar().text_size(12)
    // (As tall as what is there for one pull request once GitHub answers: the button isn't moved from under the pointer.)
    .when(!m || (!facts && !m.error), (el) => el.child(line(L("GitHub に状態を聞いています…", "Asking GitHub…"), t.dim).min_h(70)))
    .when(Boolean(m?.error), (el) => el.child(line(m.error, t.blocked)))
    .when(Boolean(facts), (el) => el
      .child(line(facts.stack
        ? L(`GitHub のスタック #${facts.stack.number}（${facts.stack.size} 件）の、下から次の ${facts.set.length} 件をまとめてマージします。全部マージされるか、どれもマージされないかのどちらかです。`,
          `Merges these ${facts.set.length} of GitHub stack #${facts.stack.number} (${facts.stack.size} in all), bottom first: all of them or none.`)
        : L(`${pr.repoName} #${pr.number} を ${pr.base} にマージします。`, `Merges ${pr.repoName} #${pr.number} into ${pr.base}.`)))
      .when(Boolean(facts.method), (e) => e.child(line(`${L("方式", "Method")}: ${METHOD[facts.method]()}`)))
      .child(v_flex().flex_none().gap(4).children(facts.set.map((p) => {
        const [label, color] = stateOf(p);
        return h_flex().flex_none().gap(8).items_center()
          .child(div().flex_none().text_color(t.muted).child(`#${p.number}`))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(p.title))
          .child(div().flex_none().text_size(11).text_color(color).child(label));
      })))
      .when(why.length > 0, (e) => e.children(why.map((w) => line(w, t.blocked))))
      .when(ready && facts.set.some((p) => p.mergeState === "UNSTABLE"), (e) => e.child(line(L("必須ではないチェックが失敗しているか、まだ終わっていませんが、マージできます。", "A check that isn't required failed or hasn't finished; it can still merge."), t.ansi3))))
    .child(div().id("merge-go").flex_none().h(30).flex().items_center().justify_center().rounded(8).text_size(12).border(1)
      .border_color(pressable ? t.ansi2 : t.border)
      .bg(pressable && v.mergeConfirm ? t.ansi2 : t.surface).text_color(!pressable ? t.dim : v.mergeConfirm ? t.background : t.foreground)
      .when(pressable, (el) => el.cursor_pointer().hover((s) => s.opacity(0.85)).on_click((_e, cx) => pressMerge(v, pr, cx)))
      .child(v.merging ? L("マージ中…", "Merging…")
        : v.mergeConfirm ? L("もう一度押すと GitHub でマージします", "Press again to merge on GitHub")
        : facts?.set.length > 1 ? L(`${facts.set.map((p) => `#${p.number}`).join(" → ")} をマージ`, `Merge ${facts.set.map((p) => `#${p.number}`).join(" → ")}`)
        : L("マージ", "Merge")))
    .when(Boolean(v.mergeError), (el) => el.child(line(v.mergeError, t.blocked)))
    .child(div().id("merge-reload").flex_none().text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => loadMerge(v, pr, cx)).child(L("読み直す", "Read again")));
}
