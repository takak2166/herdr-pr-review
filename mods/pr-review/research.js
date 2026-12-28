// Research ("下調べ"): a coding agent (Claude Code, Codex or Cursor: AGENTS) reads a pull request before you do and points at kinds of
// place in its diff, each as a candidate for a line comment, not as an explanation of the code:
//   mismatch     the code disagrees with the PR's description, a design document or ADR, or
//                another part of the code
//   unexplained  a choice a reader will ask "why" about, whose reason is in no code comment, nor
//                the description, nor a design document or ADR
//   supplement   (your own pull request only) a choice the code and the description don't explain
//                but a design document or ADR does: a comment of your own can tell reviewers so,
//                and the finding's comment is that comment, citing the document
// The explaining is the author's to do, in code comments or comments on their own pull request:
// on someone else's pull request a finding becomes a question to them, on your own a reminder of
// what to explain. The agent runs headless in the head commit's files (research.sh), only reading; the answer is kept per head commit in data/pr-review/research/. The documents the
// description links to on GitHub (an ADR in another repository) are read beforehand and go into the
// request, since the agent sees only this repository's files: what they explain needs no more.

import { exec, appHome, home, readTextFile } from "herdr";
import * as fs from "fs/promises";
import { cloneOf, ensureCommit, noClone } from "./code.js";
import { api, hostOf } from "./github.js";
import { L } from "./i18n.js";

// How much of the diff goes into the request; the agent reads the files for the rest.
const MAX_DIFF = 150000;
const MAX_BODY = 20000;
const MAX_FINDINGS = 12;
// The linked documents read: how many, and how much of each.
const MAX_DOCS = 5;
const MAX_DOC = 40000;
// A file shown on GitHub (`https://<host>/<owner>/<repo>/blob/<ref>/<path>`) whose path ends in
// a text document's extension; the path stops there, so "…/adr.md）" or "(…/adr.md)" leaves the
// bracket out. A ref with a slash in it (a branch `feat/x`) is read as ref `feat`, and fails.
const DOC_LINK = /https:\/\/([\w.-]+)\/([\w.-]+\/[\w.-]+)\/blob\/([^/\s]+)\/([^\s#?)>\]]+?\.(?:md|markdown|mdx|txt|adoc|rst))(?![\w.])/gi;
// An agent may read for a while on a large pull request; exec allows ten minutes at most.
const TIMEOUT = 600000;
// The agents that can research, by their key in Herdr's table of programs (knownAgents()): each one's
// name, the efforts it takes, and the model and effort it reads with unless config.json's
// `research.<key>` names others (null: the agent's own setting). They answer in their own ways
// (research.sh): Claude Code and Codex hold to the JSON schema themselves; Cursor is asked for the
// JSON in the request and its answer is read out of its text.
export const AGENTS = {
  claude: { name: "Claude Code", efforts: ["low", "medium", "high", "xhigh", "max"], model: "opus", effort: "high" },
  codex: { name: "Codex", efforts: ["minimal", "low", "medium", "high", "xhigh"], model: null, effort: null },
  cursor: { name: "Cursor", efforts: [], model: null, effort: null },
};
/** The model and effort `agent` researches with: config.json's `research.<agent>` over AGENTS'. */
export const researchSetting = (agent, research = {}) => ({ model: research[agent]?.model ?? AGENTS[agent]?.model ?? null, effort: research[agent]?.effort ?? AGENTS[agent]?.effort ?? null });
// How much a finding matters, most first: `must` the code behaves wrongly once merged, `should` it
// behaves but disagrees with what is written or leaves a reader to guess, `nit` nothing goes wrong
// if it stays. The kind says what sort of place it is; this says which to read first.
export const SEVERITIES = ["must", "should", "nit"];
const KINDS = ["mismatch", "unexplained", "supplement"];
// A finding's place in that order; one researched before there were severities goes last.
export const severityRank = (f) => { const k = SEVERITIES.indexOf(f.severity); return k < 0 ? SEVERITIES.length : k; };

// Every object closed and every field required: Codex holds only to schemas written so.
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          kind: { type: "string", enum: KINDS },
          severity: { type: "string", enum: SEVERITIES },
          path: { type: "string", description: "The file's path in the repository, as in the diff." },
          line: { type: "integer", description: "A line number of the file after the change, on an added or unchanged line shown in the diff." },
          title: { type: "string" },
          points: { type: "array", items: { type: "string" } },
          sources: { type: "array", items: { type: "string" } },
          comment: { type: "string" },
        },
        required: ["kind", "severity", "path", "line", "title", "points", "sources", "comment"],
      },
    },
  },
  required: ["findings"],
};

const dir = () => `${appHome()}/data/pr-review/research`;
const fileOf = (pr) => `${dir()}/${pr.repo.replace("/", "__")}__${pr.number ?? "local"}__${pr.sha}.json`;

/** The research kept for the pull request's head commit, or null when there is none. */
export async function readResearch(pr) {
  const path = fileOf(pr);
  if (!(await fs.exists(path))) return null;
  return JSON.parse(await fs.readFile(path, "utf8"));
}

/**
 * The documents the description links to on GitHub (design documents, ADRs), as they are at the
 * linked ref, through gh: `[{ url, repo, ref, path, text }]`, or `error` in place of `text` when one
 * can't be read (no access, gone). The first MAX_DOCS, each once. Only those on github.com or the pull
 * request's own GitHub: its author writes the links, and gh would ask any host they name.
 */
export async function linkedDocs(pr, body) {
  const docs = [];
  for (const m of body.matchAll(DOC_LINK)) {
    if (docs.length >= MAX_DOCS) break;
    const [url, host, repo, ref, raw] = m;
    if (host !== "github.com" && (pr.local || host !== hostOf(pr.url))) continue;
    // GitHub shows a path with non-ASCII letters percent-encoded; people paste either.
    const path = /%[0-9A-Fa-f]{2}/.test(raw) ? decodeURIComponent(raw) : raw;
    if (docs.some((d) => hostOf(d.url) === host && d.repo === repo && d.ref === ref && d.path === path)) continue;
    const doc = { url, repo, ref, path };
    try {
      doc.text = await api(host, ["-H", "Accept: application/vnd.github.raw", `repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`]);
    } catch (e) {
      doc.error = String(e?.message ?? e);
    }
    docs.push(doc);
  }
  return docs;
}

function docsPart(docs) {
  if (!docs.length) return "";
  const one = (d) => {
    const head = `### ${d.repo} ${d.path}（${d.ref}）`;
    if (d.error) return `${head}\n${L(`（読めませんでした: ${d.error}）`, `(could not be read: ${d.error})`)}`;
    const cut = d.text.length > MAX_DOC ? `${d.text.slice(0, MAX_DOC)}\n${L("…（残りは省略）", "… (the rest is left out)")}` : d.text;
    return `${head}\n${cut}`;
  };
  return `\n\n${L("## PR からリンクされた文書", "## Documents the description links to")}\n${docs.map(one).join("\n\n")}`;
}

function request(pr, { body, diff, mine, docs, inText }) {
  const cut = diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n${L("…（差分の残りは省略。必要ならファイルを読んでください）", "… (the rest of the diff is left out; read the files when needed)")}` : diff;
  const linked = docsPart(docs);
  const unread = docs.some((d) => d.error);
  return L(
    `あなたは Pull Request のレビューの下調べをします。今いるフォルダは、この PR の head のコミットのファイル一式です。ファイルを読んだり検索したりはできますが、ファイルの変更や書き込みはしないでください。

PR: ${pr.url}
題: ${pr.title}
作者: ${pr.author}${mine ? "（このレビュー画面を使っている本人の PR）" : ""}

## PR の本文
${body || "（本文なし）"}${linked}

## 差分
${cut}

## やること
差分の中から、次の${mine ? " 3 " : " 2 "}種類の場所を探してください。
- mismatch: コードが、PR の本文・設計書や ADR（リポジトリにあるものと、PR からリンクされたもの）・コードのほかの場所と食い違っているところ。例: 設計書の条件と実装の条件が違う、同じ値がほかの場所にもあって片方だけ変わっている、検査を通らない経路がある。
- unexplained: 読み手が「なぜこうしたのか」と疑問に思う選択で、その理由がコードのコメントにも、PR の本文にも、設計書や ADR（リポジトリにあるものと、PR からリンクされたもの）にも書かれていないところ。例: 根拠の分からない数値、珍しい条件、消した振る舞い、回避策。${mine ? "\n- supplement: コードや PR の本文からは読み取れないが、設計書や ADR には理由や前提が書いてあるところ。レビューする人が設計書を開かなくても分かるよう、セルフコメントで補足する候補。レビューの助けになるものだけを挙げ、severity は nit にする。" : ""}

設計書や ADR は、上の「PR からリンクされた文書」と、リポジトリの docs/・adr/・design.md・README・CLAUDE.md・AGENTS.md などを検索して読んでください。設計書や ADR に理由が書いてあれば、それで説明は足りています。コードのコメントや PR で書き直すことを求めないでください${mine ? "（unexplained にはせず、レビューの助けになるなら supplement にする）" : ""}。${unread ? "\n\n読めなかった文書があります。その文書で決めていそうなこと（設定値・時刻・回数・方式の理由など）は、unexplained にしないでください。" : ""}

書かないもの: 書き方の好み、一般論の助言、コードがしていることの言い換え、すでにコメント・本文・設計書や ADR で説明されていること${mine ? "（supplement を除く）" : ""}、この PR が変えていないコードにもともとある問題（この PR の変更でその問題が新しく起きる・広がる場合は書く）。見つからなければ findings は空で構いません。多くても ${MAX_FINDINGS} 件、must・should・nit の順に。

## 重さ（severity）
種類（mismatch・unexplained${mine ? "・supplement" : ""}）とは別に、どれだけ重いかを選んでください。
- must: マージすると、ふつうの使い方で動きが誤るもの。結果やデータが間違う、エラーになる、たどり着けない値や経路がある、同じ直しが要る場所の直し漏れ。
- should: 動きは正しいが、PR の本文・設計書・コードのコメントと実装が食い違うもの、理由が書かれておらず読み手が誤解しそうなもの。まれな条件でだけ動きが誤るもの（同時に操作したとき、画面を開いたまま日付や月をまたいだとき、API の件数の上限を超えたときなど）もここ。
- 差分が文書（設計書・ADR・README など）だけの PR では、マージしても動きは変わらないので、must にしない。
- nit: 直さなくても誰も困らないもの。名前、テストの重複や置き場所、リンクや参照の書き漏れ。

## 各項目の書き方
- path と line: 差分の中にある、変更後のファイルの行（追加された行か、差分に表示されている変更のない行）の行番号。削除された行は指せません。
- title: 1 行の見出し。
- points: 何が問題か・何が書かれていないかを${mine ? "（supplement では、コードから読み取れないことと、文書に書いてあること）" : ""}、2〜3 個の短い文で。
- sources: 根拠にした場所。supplement では、理由が書いてある設計書や ADR の節。「PR 本文」「docs/adr/00057-xxx.md「再検討する条件」」「pkg/foo/bar.go:120」のように、ファイルは節や行まで書く。リンクされた文書は「owner/repo docs/adr/xxx.md「節」」のように。unexplained で根拠がないときは、探したが説明が見つからなかった場所。
- comment: ${mine
      ? "mismatch と unexplained では、この PR の作者（本人）が、ここに何を書き足すべきかのメモ。「〜の理由をコードコメントで書く」「〜をセルフコメントで補足する」のように、書くべき内容を具体的に。理由そのものを推測で書かないこと。supplement では、そのまま PR に載せるセルフコメントの文面。設計書や ADR のどの節に書いてあるか（リンクされた文書なら、その URL も）と、その要点を 1〜3 文で。文書に書かれていないことを足さないこと。"
      : "作者に送る行コメントの下書き。丁寧な日本語で、質問か確認の形にする。答えを決めつけないこと。"}

日本語で書いてください。${inText ? `\n\n## 答え方\n答えは、次の JSON Schema に合う JSON だけにしてください。前後に文章やコードブロックの印を付けないでください。\n${JSON.stringify(SCHEMA)}` : ""}`,
    `You are researching a pull request ahead of its review. The current folder holds the files of the pull request's head commit. Read and search them, but don't change or write any file.

Pull request: ${pr.url}
Title: ${pr.title}
Author: ${pr.author}${mine ? " (the person using this review screen)" : ""}

## Description
${body || "(no description)"}${linked}

## Diff
${cut}

## What to do
Find ${mine ? "three" : "two"} kinds of place in the diff:
- mismatch: the code disagrees with the description, a design document or ADR (in the repository, or linked from the description), or another part of the code. E.g. a condition differs from the design document's, a value also defined elsewhere changed in one place only, a path that skips a check.
- unexplained: a choice a reader will ask "why" about whose reason is in no code comment, nor the description, nor a design document or ADR (in the repository, or linked from the description). E.g. a number with no stated origin, an unusual condition, removed behavior, a workaround.${mine ? "\n- supplement: a choice the code and the description don't explain but a design document or ADR does. A candidate for a comment of the author's own on the pull request, so reviewers needn't open the document. Only ones that help the review; severity nit." : ""}

Read the documents linked from the description above, and search the repository for design documents and ADRs (docs/, adr/, design.md, README, CLAUDE.md, AGENTS.md, ...). A reason written in a design document or ADR is explanation enough: don't ask for it again in a code comment or on the pull request${mine ? " (not unexplained; a supplement, when it helps the review)" : ""}.${unread ? "\n\nSome documents could not be read. Don't call unexplained what they are likely to decide (the reasons for settings, times, counts, approaches)." : ""}

Leave out: style preferences, general advice, restating what the code does, anything already explained in comments, the description, or a design document or ADR${mine ? " (but for supplement)" : ""}, and problems already in code this pull request doesn't change (unless its change makes them happen or reach further). An empty list is fine. At most ${MAX_FINDINGS}: must first, then should, then nit.

## Severity
Apart from the kind (mismatch, unexplained${mine ? ", supplement" : ""}), say how much it matters:
- must: once merged, the code behaves wrongly in ordinary use. Wrong results or data, an error, a value or path that can't be reached, a place left unfixed that needed the same fix.
- should: it behaves, but disagrees with the description, a design document or a code comment, or its reason is missing where a reader is likely to get it wrong. Also what goes wrong only under rare conditions (simultaneous actions, a screen left open across a day or month, more items than an API returns).
- When the diff changes only documents (design documents, ADRs, READMEs), merging changes no behavior: nothing is must.
- nit: nobody is hurt if it stays. Names, duplicated or misplaced tests, a missing link or reference.

## Each finding
- path and line: a line of the file after the change that the diff shows (added, or unchanged context). Removed lines can't be pointed at.
- title: a one-line heading.
- points: two or three short sentences on what is wrong or missing${mine ? " (for supplement, what the code doesn't show and what the document says)" : ""}.
- sources: where the grounds are (for supplement, the section of the design document or ADR that gives the reason): "the description", "docs/adr/00057-xxx.md 'When to revisit'", "pkg/foo/bar.go:120", files down to the section or line; a linked document as "owner/repo docs/adr/xxx.md 'Section'". For unexplained with no grounds, where you looked and found no reason.
- comment: ${mine
      ? "for mismatch and unexplained, a note for the author (the person using this screen) on what to add here: \"explain why … in a code comment\", \"add a comment on the pull request about …\". Say what to explain; don't guess the reason. For supplement, the author's own comment, ready to post: which section of which document gives the reason (its URL, for a linked one) and the gist in one to three sentences. Add nothing the document doesn't say."
      : "a draft line comment to the author, polite, as a question or a check. Don't presume the answer."}

Write in English.${inText ? `\n\n## Your answer\nAnswer with JSON matching this JSON Schema and nothing else: no text before or after it, no code fence.\n${JSON.stringify(SCHEMA)}` : ""}`);
}

// The JSON a text answer holds: all of it, or its last object that parses (an agent may write a
// sentence first, or put the JSON in a code block).
function jsonIn(text) {
  const t = text.trim();
  try { return JSON.parse(t); } catch {}
  const end = t.lastIndexOf("}");
  for (let i = t.indexOf("{"); i >= 0 && i < end; i = t.indexOf("{", i + 1)) {
    try { return JSON.parse(t.slice(i, end + 1)); } catch {}
  }
  return null;
}

// Codex's own model and effort, from ~/.codex/config.toml: its top-level `model` and
// `model_reasoning_effort`, before any [section]. Each null when not set there.
async function codexDefaults() {
  const out = { model: null, effort: null };
  const text = await readTextFile(`${home()}/.codex/config.toml`).catch(() => "");
  for (const line of String(text ?? "").split("\n")) {
    if (/^\s*\[/.test(line)) break;
    const m = line.match(/^\s*(model|model_reasoning_effort)\s*=\s*"([^"]*)"/);
    if (m) out[m[1] === "model" ? "model" : "effort"] = m[2];
  }
  return out;
}

// What the agent answered, in one shape: `{ findings, cost, models, effort }` (cost in USD when the
// agent reports it, else null; models: the ones that answered, as the agent reports them, else the one
// asked for, else its own setting's; effort: the one asked for, else its own setting's when known).
// Throws with the agent's own words when it failed.
async function answerOf(agent, r, model, effort) {
  const name = AGENTS[agent].name;
  const last = () => `${name}: ${(r.stderr.trim().split("\n").filter(Boolean).slice(-1)[0] || `exit ${r.code}`).slice(0, 200)}`;
  if (agent === "cursor") {
    // One event a line: `init` first (the model, as Cursor names it for people), `result` last.
    const events = r.stdout.split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
    const init = events.find((e) => e.type === "system" && e.subtype === "init");
    const out = [...events].reverse().find((e) => e.type === "result");
    if (!out) throw new Error(last());
    if (out.is_error) throw new Error(`${name}: ${String(out.result ?? out.subtype ?? "no answer").slice(0, 200)}`);
    const found = jsonIn(String(out.result ?? ""));
    if (!Array.isArray(found?.findings)) throw new Error(L(`${name}: 答えに findings の JSON がありません（${String(out.result ?? "").slice(0, 120)}）`, `${name}: no findings JSON in the answer (${String(out.result ?? "").slice(0, 120)})`));
    const used = init?.model ?? model;
    return { findings: found.findings, cost: null, models: used ? [used] : [], effort };
  }
  let out;
  try { out = JSON.parse(r.stdout); } catch { throw new Error(last()); }
  if (agent === "codex") {
    if (r.code !== 0 || !Array.isArray(out?.findings)) throw new Error(last());
    // Codex says nothing of its model while it runs: unless one was asked for, it is config.toml's.
    const own = model && effort ? {} : await codexDefaults();
    const used = model ?? own.model;
    return { findings: out.findings, cost: null, models: used ? [used] : [], effort: effort ?? own.effort };
  }
  if (out.is_error) throw new Error(`${name}: ${String(out.result ?? out.subtype ?? "no answer").slice(0, 200)}`);
  if (!out.structured_output) throw new Error(`${name}: ${String(out.result ?? out.subtype ?? "no answer").slice(0, 200)}`);
  return { findings: out.structured_output.findings ?? [], cost: out.total_cost_usd ?? null, models: Object.keys(out.modelUsage ?? {}), effort };
}

/**
 * Asks `agent` (a key of AGENTS) about the pull request and keeps the answer for its head commit.
 * `files` are the parsed diff's files: a finding on a line the diff doesn't show is left out
 * (counted in `dropped`). `model` and `effort` are passed to the agent as they are (null: its own
 * setting). Resolves with `{ sha, at, mine, findings, dropped, cost, agent, model, effort, models, docs }`,
 * the findings most severe first (`docs`: the linked documents, `{ url, read }` each).
 */
export async function runResearch(pr, { body, diff, files, mine, agent = "claude", model = null, effort = null }) {
  const spec = AGENTS[agent];
  if (!spec) throw new Error(L(`下調べは ${Object.values(AGENTS).map((x) => x.name).join("・")} でできます（${agent} ではできません）`, `Research works with ${Object.values(AGENTS).map((x) => x.name).join(", ")} (not ${agent})`));
  if (effort && !spec.efforts.includes(effort)) throw new Error(spec.efforts.length
    ? L(`config.json の research.${agent}.effort は ${spec.efforts.join(" / ")} のどれかにしてください（${effort}）`, `config.json's research.${agent}.effort must be one of ${spec.efforts.join(" / ")} (${effort})`)
    : L(`${spec.name} には effort を指定できません（config.json の research.${agent}.effort）`, `${spec.name} takes no effort (config.json's research.${agent}.effort)`));
  const clone = await cloneOf(pr);
  if (!clone) throw new Error(noClone(pr));
  await ensureCommit(clone, pr);
  const docs = await linkedDocs(pr, body);
  await fs.mkdir(dir(), { recursive: true });
  const req = `${fileOf(pr)}.request.md`, schema = `${fileOf(pr)}.schema.json`;
  await fs.writeFile(req, request(pr, { body: body.slice(0, MAX_BODY), diff, mine, docs, inText: agent === "cursor" }));
  await fs.writeFile(schema, JSON.stringify(SCHEMA));
  const r = await exec("sh", [`${appHome()}/mods/pr-review/research.sh`, agent, clone, pr.sha, req, schema, model ?? "", effort ?? ""], { timeout: TIMEOUT });
  await fs.unlink(req).catch(() => {});
  await fs.unlink(schema).catch(() => {});
  if (r.code === 2) throw new Error(L(`${spec.name} が見つかりません`, `${spec.name} not found`));
  const answer = await answerOf(agent, r, model, effort);
  const shown = (f) => files.some((x) => x.path === f.path && x.rows.some((row) => row.side === "RIGHT" && row.line === f.line));
  // Most severe first, in the agent's order within each (the sort keeps it).
  const all = answer.findings.filter((f) => mine || f.kind !== "supplement").slice(0, MAX_FINDINGS).sort((a, b) => severityRank(a) - severityRank(b));
  const findings = all.filter(shown).map((f, i) => ({ ...f, id: `${i}-${f.path}:${f.line}` }));
  const kept = { sha: pr.sha, at: new Date().toISOString(), mine, findings, dropped: all.length - findings.length, cost: answer.cost, agent, model, effort: answer.effort, models: answer.models, docs: docs.map((d) => ({ url: d.url, read: !d.error })) };
  await fs.writeFile(fileOf(pr), JSON.stringify(kept, null, 2));
  return kept;
}
