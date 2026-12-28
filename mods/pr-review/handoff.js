// Handing the comments written on a branch here (local.js) to a coding agent that fixes them in its folder:
// what "Submit review" is on a pull request. The comments stay on their lines, marked handed over, until they
// are deleted; what the agent then changes is what changed "since" (part.js).

import { div } from "gpui-kit";
import { v_flex, h_flex, Editor } from "gpui-base";
import { hc, panes, notify } from "herdr";
import { L } from "./i18n.js";

const stop = (_e, cx) => cx.stop_propagation();

/** The agents running in a folder: `{ terminal, tab, name, status }`. (A terminal of another machine is "machine/t7".) */
export const agentsIn = (dir) => panes().filter((p) => p.status && p.terminal && !p.terminal.includes("/") && (p.cwd === dir || p.cwd?.startsWith(`${dir}/`)))
  .map((p) => ({ terminal: p.terminal, tab: p.tab, name: p.program?.name ?? p.app ?? "", status: p.status }));

/** The comments not handed over yet. (On a pull request, none ever is.) */
export const unsent = (drafts) => drafts.filter((d) => !d.handed);

function request(v, pr, drafts) {
  const more = v.reviewBody.value().trim();
  const one = (d) => [v.draftHead(d), ...(d.text?.trim() ? [`> ${d.text.trim()}`] : []), d.body].join("\n");
  return [
    L(`${pr.repoName} のブランチ ${pr.head}（フォルダ ${pr.dir}）の変更を、${pr.base} から分かれたところ（${pr.baseSha.slice(0, 7)}）と比べてレビューしました。次のコメントに、このフォルダのファイルを直して対応してください。`,
      `I reviewed the changes on branch ${pr.head} of ${pr.repoName} (folder ${pr.dir}), compared with where it left ${pr.base} (${pr.baseSha.slice(0, 7)}). Address these comments by changing the files in this folder.`),
    ...(more ? [more] : []), ...drafts.map(one),
    L("コメントへの質問や、直さないほうがよいと考えたものは、直さずに理由を答えてください。最後に、コメントごとに何をしたかを短くまとめてください。コミット、push、PR の作成、GitHub への投稿はしないでください。",
      "Where a comment is a question, or you think it is better left as it is, answer with the reason instead of changing it. End with what you did about each comment, in short. Don't commit, push, open a pull request or post to GitHub."),
  ].join("\n\n");
}

/** Hands the comments and the summary over: to the agent in `terminal`, or, with null, to one started in the folder. */
export function handOff(v, terminal, cx) {
  if (v.sending) return;
  v.keepUnsent();
  const pr = v.picked, drafts = unsent(v.draftsOf()), summary = v.reviewBody.value();
  if (!drafts.length && !summary.trim()) { v.sendError = L("渡す内容がありません。行コメントか、全体への指示を書いてください。", "Nothing to hand over: write a line comment or something about the whole."); cx.notify(); return; }
  const text = request(v, pr, drafts);
  v.sending = true;
  v.sendError = null;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      if (terminal) {
        const r = await hc(["send", terminal, text]);
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n")[0] || `exit ${r.code}`);
      } else v.startChat(pr, pr.dir, text, cx);
      v.handedOver(pr, drafts, summary);
      notify({ title: L("エージェントに渡しました", "Handed over"), body: `${pr.repoName} ${pr.head}`, level: "success" });
    } catch (e) {
      const why = String(e?.message ?? e).slice(0, 300);
      if (v.picked?.url === pr.url) v.sendError = why;
      else notify({ title: L("エージェントに渡せませんでした", "Could not hand the comments over"), body: `${pr.repoName} ${pr.head}\n${why}`, level: "warning" });
    }
    v.sending = false;
    cx.notify();
  });
}

const STATUS = { working: () => L("作業中", "working"), blocked: () => L("返事待ち", "waiting for an answer"), idle: () => L("待機中", "idle"), done: () => L("待機中", "idle") };

export function handoffPane(v, t) {
  const pr = v.picked, drafts = v.draftsOf(), left = unsent(drafts), handed = drafts.filter((d) => d.handed), agents = agentsIn(pr.dir);
  const button = (id, label, color, to) => div().id(id).flex_none().h(30).px(12).flex().items_center().justify_center().rounded(8).text_size(12)
    .bg(t.surface).text_color(t.foreground).border(1).border_color(color).cursor_pointer().hover((s) => s.opacity(0.85)).on_click((_e, cx) => handOff(v, to, cx))
    .child(div().min_w(0).truncate().child(v.sending ? L("渡しています…", "Handing over…") : label));
  return v_flex().id("handoff-scroll").flex_1().min_h(0).p(12).gap(8).overflow_y_scroll().text_size(12)
    .child(div().flex_none().text_color(t.muted).child(L(`行コメント ${left.length} 件と、下に書いた指示を、エージェントに渡して直してもらいます。GitHub には何も送りません。`, `Hands ${left.length} line comment(s) and what is written below to an agent to fix. Nothing goes to GitHub.`)))
    .when(left.length > 0, (el) => el.child(v.draftList(t, left)))
    .child(div().flex_none().text_size(11).text_color(t.dim).child(L("全体への指示（空でもかまいません）", "About the whole (may be empty)")))
    .child(div().id("review-body").flex_1().min_h(80).rounded(6).border(1).border_color(t.input).bg(t.background).overflow_hidden()
      .on_mouse_down("left", stop).child(Editor.new(v.reviewBody).size_full()))
    .when(Boolean(v.sendError), (el) => el.child(div().flex_none().px(8).py(6).rounded(8).bg(t.blocked + "1f").text_color(t.foreground).child(v.sendError)))
    .children(agents.map((a) => button(`hand-${a.terminal}`, L(`ここで動いている ${a.name}（${STATUS[a.status]?.() ?? a.status}）に渡す`, `To the ${a.name} running here (${STATUS[a.status]?.() ?? a.status})`), t.accent, a.terminal)))
    .child(button("hand-new", L(`新しい ${v.agentOf().name} を始めて渡す`, `To a new ${v.agentOf().name}`), agents.length ? t.border : t.accent, null))
    .when(handed.length > 0, (el) => el
      .child(v.draftList(t, handed, "handed", L(`渡したコメント ${handed.length} 件（確かめたら消してください）`, `${handed.length} handed over (delete each once checked)`)))
      .child(h_flex().flex_none().justify_end().child(div().id("handed-clear").flex_none().px(8).h(20).flex().items_center().rounded(4).border(1).border_color(t.border).text_size(11).text_color(t.muted)
        .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { v.removeDrafts(pr.url, handed); v.rebuild(); cx.notify(); }).child(L("渡したコメントを全部消す", "Delete all handed over")))));
}
