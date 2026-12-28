// Everything the review screen asks GitHub, through the `gh` CLI (so it sees what your login sees):
// github.com, and a company's own GitHub (name.ghe.com) when `gh` is signed in there too.
// Reading: lists of pull requests, one pull request's details, diff and Viewed files.
// Writing: a review with its line comments, sent when you press send, and the Viewed marks you set.

import { exec, appHome, readTextFile } from "herdr";
import { L } from "./i18n.js";
import * as fs from "fs/promises";

export async function gh(args, timeout = 60000) {
  const r = await exec("gh", args, { timeout });
  if (r.code !== 0) {
    const said = (r.stderr.trim().split("\n")[0] || `exit ${r.code}`).slice(0, 220), why = whyOf(r.stdout).slice(0, 220);
    throw new Error(`gh ${args.slice(0, 2).join(" ")}: ${said}${why && !said.includes(why) ? `: ${why}` : ""}`);
  }
  return r.stdout;
}

// What a refusal's answer says beyond gh's own line ("Validation Failed"): its `errors`, or nothing.
function whyOf(stdout) {
  try { return (JSON.parse(stdout).errors ?? []).map((e) => (typeof e === "string" ? e : e.message ?? [e.resource, e.field, e.code].filter(Boolean).join(" "))).join("; "); } catch { return ""; }
}

const PR_FIELDS = `
  number title url state isDraft updatedAt createdAt
  author { login __typename }
  repository { nameWithOwner name defaultBranchRef { name } }
  baseRefName headRefName headRefOid additions deletions changedFiles reviewDecision
  labels(first: 5) { nodes { name color } }
  assignees(first: 3) { nodes { login } }
  commits(last: 1) { nodes { commit { committedDate statusCheckRollup { state } } } }
  viewerLatestReview { state submittedAt commit { oid } }
  latestReviews(first: 10) { nodes { author { login __typename } } }
  viewerDidAuthor`;

// A page of this size: GitHub answers 502 when one query asks for too much at once.
const PAGE = 40;
const SEARCH = `query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: ${PAGE}, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { ${PR_FIELDS} } }
  }
}`;

/** The GitHub an address is on: "github.com", or a company's own. */
export function hostOf(url) {
  const host = /^https:\/\/([\w.-]+)\//.exec(url)?.[1];
  if (!host) throw new Error(L(`GitHub のアドレスではありません: ${url}`, `Not a GitHub address: ${url}`));
  return host;
}

/** The address of the repository pull request `pr` is in (of a branch here, its origin's, or null). */
export const repoUrl = (pr) => (pr.local ? pr.web : pr.url.replace(/\/pull\/\d+$/, ""));

/** `gh api` on the GitHub `host`. Always named: `gh api` alone asks its default host, so it would read
 *  from, or write to, a repository of the same name on another GitHub. */
export const api = (host, args, timeout) => gh(["api", "--hostname", host, ...args], timeout);

/** The GitHubs `gh` is signed in to. One too old to list them is asked about github.com. */
export async function hosts() {
  const r = await exec("gh", ["auth", "status", "--json", "hosts", "--jq", ".hosts | keys[]"], { timeout: 60000 });
  const names = r.code === 0 ? r.stdout.split("\n").filter(Boolean) : [];
  return names.length ? names : ["github.com"];
}

const slim = (n) => ({
  url: n.url,
  number: n.number,
  title: n.title,
  state: n.state,
  draft: n.isDraft,
  updatedAt: n.updatedAt,
  createdAt: n.createdAt,
  author: n.author?.login ?? "ghost",
  bot: n.author?.__typename === "Bot" || /\[bot\]$/.test(n.author?.login ?? ""),
  repo: n.repository.nameWithOwner,
  repoName: n.repository.name,
  defaultBranch: n.repository.defaultBranchRef?.name ?? "main",
  base: n.baseRefName,
  head: n.headRefName,
  sha: n.headRefOid,
  add: n.additions,
  del: n.deletions,
  files: n.changedFiles,
  decision: n.reviewDecision ?? null,
  labels: (n.labels?.nodes ?? []).map((l) => ({ name: l.name, color: `#${l.color}` })),
  assignees: (n.assignees?.nodes ?? []).map((a) => a.login),
  ci: n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null,
  pushedAt: n.commits?.nodes?.[0]?.commit?.committedDate ?? n.updatedAt,
  myReview: n.viewerLatestReview ? { state: n.viewerLatestReview.state, at: n.viewerLatestReview.submittedAt, sha: n.viewerLatestReview.commit?.oid ?? null } : null,
  mine: n.viewerDidAuthor,
  // The people (not bots) who have reviewed it, each once.
  reviewers: (n.latestReviews?.nodes ?? []).filter((r) => r.author && r.author.__typename !== "Bot").map((r) => r.author.login),
});

const ONE = `query($url: URI!) { resource(url: $url) { ... on PullRequest { ${PR_FIELDS} } } }`;

/** One pull request by its URL, as the lists carry it, whether open or not. */
export async function onePr(url) {
  const n = JSON.parse(await api(hostOf(url), ["graphql", "-f", `query=${ONE}`, "-f", `url=${url}`])).data.resource;
  if (!n?.url) throw new Error(L(`PR が見つかりません: ${url}`, `No pull request at ${url}`));
  return slim(n);
}

/** Open pull requests on `host` matching a GitHub search (`is:pr is:open` is added), up to `limit`.
 *  Returns `{ prs, total }`; `total` above `prs.length` means the list was cut. */
export async function searchPrs(host, query, limit = 100) {
  const prs = [];
  let after = null, total = 0;
  while (prs.length < limit) {
    const args = ["graphql", "-f", `query=${SEARCH}`, "-f", `q=is:pr is:open archived:false ${query}`];
    if (after) args.push("-f", `after=${after}`);
    // A 502 is GitHub giving up on a heavy page; the same page usually comes back on a second try.
    const out = await api(host, args).catch((e) => (/HTTP 50[234]/.test(String(e?.message)) ? api(host, args) : Promise.reject(e)));
    const data = JSON.parse(out).data.search;
    total = data.issueCount;
    for (const n of data.nodes) if (n?.url) prs.push(slim(n));
    if (!data.pageInfo.hasNextPage) break;
    after = data.pageInfo.endCursor;
  }
  return { prs: prs.slice(0, limit), total };
}

/** A login as GitHub's two APIs both give it: an app's is "name[bot]" in one, "name" in the other. */
export const plainLogin = (login) => String(login ?? "").replace(/\[bot\]$/, "");

/** The parts of one pull request the list doesn't carry: its text, commits, reviews,
 *  conversation, checks, and the comments already on its lines. */
export async function prDetail(pr) {
  const [owner, name] = pr.repo.split("/"), host = hostOf(pr.url);
  const [view, inline, found] = await Promise.all([
    gh(["pr", "view", pr.url, "--json", "body,commits,reviews,comments,statusCheckRollup,mergeable,mergeStateStatus"]),
    api(host, ["--paginate", `repos/${pr.repo}/pulls/${pr.number}/comments?per_page=100`, "--jq",
      ".[] | {id, reply: .in_reply_to_id, path, line: (.line // .original_line), side: (.side // \"RIGHT\"), outdated: (.line == null and .subject_type != \"file\"), whole: (.subject_type == \"file\"), user: .user.login, avatar: .user.avatar_url, body, at: .created_at}"]),
    // Whether each thread is resolved (and may be, by you), which commits are merges, and the pictures of those who reviewed or commented: only GitHub's
    // GraphQL API says so (the first 100 threads).
    api(host, ["graphql", "-f", `query=${THREADS}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${pr.number}`]),
  ]);
  const d = JSON.parse(view);
  const threadOf = new Map();
  const { reviewThreads, reviews, comments, commits } = JSON.parse(found).data.repository.pullRequest;
  for (const t of reviewThreads.nodes) for (const c of t.comments.nodes) threadOf.set(c.databaseId, t);
  const merges = new Set(commits.nodes.filter((n) => n.commit.parents.totalCount > 1).map((n) => n.commit.oid));
  const lines = inline.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return {
    // Each commenter's picture, by login (plainLogin): its address on GitHub.
    avatars: Object.fromEntries([...lines.map((c) => [c.user, c.avatar]), ...[...reviews.nodes, ...comments.nodes].map((c) => [c.author?.login, c.author?.avatarUrl])]
      .filter(([login, url]) => login && url).map(([login, url]) => [plainLogin(login), url])),
    body: d.body ?? "",
    mergeable: d.mergeable ?? null,
    mergeState: d.mergeStateStatus ?? null,
    commits: (d.commits ?? []).map((c) => ({ oid: c.oid, merge: merges.has(c.oid), title: c.messageHeadline, author: c.authors?.[0]?.login ?? c.authors?.[0]?.name ?? "", at: c.committedDate })),
    reviews: (d.reviews ?? []).filter((r) => r.state !== "PENDING").map((r) => ({ user: r.author?.login ?? "", state: r.state, body: r.body ?? "", at: r.submittedAt })),
    comments: (d.comments ?? []).map((c) => ({ user: c.author?.login ?? "", body: c.body ?? "", at: c.createdAt })),
    checks: (d.statusCheckRollup ?? []).map((c) => ({ name: c.name ?? c.context ?? "", state: c.conclusion || c.state || c.status || "" })),
    // `thread`: the id to resolve its thread by, or take that back; none when it isn't for you to do.
    threads: lines.map((c) => { const t = threadOf.get(c.id); return { ...c, resolved: Boolean(t?.isResolved), thread: t?.viewerCanResolve || t?.viewerCanUnresolve ? t.id : null }; }),
  };
}

// Pictures uploaded to GitHub (drag-and-drop into a description): only the login may read them.
const UPLOADED = /^https:\/\/(?:github\.com|[\w-]+\.ghe\.com)\/(?:user-attachments|[^/]+\/[^/]+)\/assets\/[\w-]+$/;
const IMAGES = "data/pr-review/images";

const PICTURE = /!\[([^\]]*)\]\((\S+?)(?:\s+"[^"]*")?\)|<img\b[^>]*>/gi;

// The uploaded pictures written in `text` (Markdown `![alt](url)` or HTML `<img>`) as `{ url, alt }`,
// and `text` without them; other pictures stay in the text.
function picturesIn(text) {
  const pics = [];
  const rest = text.replace(PICTURE, (all, mdAlt, mdUrl) => {
    const tag = all.startsWith("<");
    const url = tag ? /\bsrc=["']([^"']+)["']/i.exec(all)?.[1] : mdUrl;
    if (!url || !UPLOADED.test(url)) return all;
    pics.push({ url, alt: (tag ? /\balt=["']([^"']*)["']/i.exec(all)?.[1] : mdAlt) ?? "" });
    return "";
  });
  return { pics, text: rest.trim() };
}

// A table row's cells (pipes escaped as \| stay in their cell).
const cellsOf = (line) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim());

/** A description in the parts the review screen draws: `{ kind: "text", text }` (Markdown),
 *  `{ kind: "pics", pics }` (a line of uploaded pictures alone) and `{ kind: "table", head, rows }`
 *  (a table with uploaded pictures in it: each cell `{ text, pics }`). Code blocks stay text. */
export function bodyParts(text) {
  const parts = [];
  const lines = text.split("\n");
  let prose = [], fence = null;
  const flush = () => { if (prose.join("\n").trim()) parts.push({ kind: "text", text: prose.join("\n") }); prose = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const open = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) { if (open && open[1][0] === fence[0] && open[1].length >= fence.length) fence = null; prose.push(line); continue; }
    if (open) { fence = open[1]; prose.push(line); continue; }
    if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? "")) {
      let end = i + 2;
      while (end < lines.length && /^\s*\|/.test(lines[end])) end++;
      const table = lines.slice(i, end);
      if (table.some((l) => picturesIn(l).pics.length)) {
        flush();
        const cell = (c) => picturesIn(c);
        parts.push({ kind: "table", head: cellsOf(table[0]).map(cell), rows: table.slice(2).map((l) => cellsOf(l).map(cell)) });
      } else prose.push(...table);
      i = end - 1;
      continue;
    }
    const alone = picturesIn(line);
    if (alone.pics.length && !alone.text) { flush(); parts.push({ kind: "pics", pics: alone.pics }); continue; }
    prose.push(line);
  }
  flush();
  return parts;
}

// Reads the picture at $1 once into the file $2 (`read`: the command that prints it), with the extension
// its kind calls for, and prints that file and what `file` says of it. Two at once each have a part file ($).
const fetchOnce = (read) => `for f in "$2".*; do case "$f" in *.part) continue;; esac; [ -s "$f" ] && { echo "$f"; file -b "$f"; exit 0; }; done
mkdir -p "$(dirname "$2")" || exit 1
${read} > "$2.$$.part" || { rm -f "$2.$$.part"; exit 1; }
case "$(file -b --mime-type "$2.$$.part")" in image/png) e=png;; image/jpeg) e=jpg;; image/gif) e=gif;; image/webp) e=webp;; *) echo "not a picture: $(file -b --mime-type "$2.$$.part")" >&2; rm -f "$2.$$.part"; exit 1;; esac
mv "$2.$$.part" "$2.$e" && echo "$2.$e" && file -b "$2.$e"`;

const AVATARS = "data/pr-review/avatars";
const avatarFiles = new Map();

/** The pictures of commenters on `host` (`avatars`, prDetail's: login → address): login → its file under the
 *  app's home (for `image()`). Each is read once and kept; one that can't be read is left out. A login names
 *  someone else on another GitHub, so each keeps its own. */
export async function avatarsOf(host, avatars) {
  const dir = `${AVATARS}/${host}`, key = (login) => `${dir}/${login}`;
  await Promise.all(Object.entries(avatars).filter(([login]) => !avatarFiles.has(key(login))).map(async ([login, url]) => {
    const r = await exec("sh", ["-c", fetchOnce('curl -sfL --max-time 15 "$1"'), "sh", `${url}${url.includes("?") ? "&" : "?"}s=64`, `${appHome()}/${key(login)}`]);
    if (r.code === 0) avatarFiles.set(key(login), `${dir}/${r.stdout.split("\n")[0].split("/").pop()}`);
  }));
  return Object.fromEntries(Object.keys(avatars).filter((login) => avatarFiles.has(key(login))).map((login) => [login, avatarFiles.get(key(login))]));
}

// The signed addresses of a description's uploaded pictures, by the picture's id. A company's GitHub gives
// an uploaded picture to a browser's login only; its API names them signed (for some minutes) in the
// description's HTML.
async function signedPictures(pr) {
  const html = await api(hostOf(pr.url), ["-H", "Accept: application/vnd.github.html+json", `repos/${pr.repo}/pulls/${pr.number}`, "--jq", ".body_html"]);
  return new Map([...html.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map(([, src]) => src.replace(/&amp;/g, "&"))
    .map((src) => [/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.\w+\?/.exec(src)?.[1], src]).filter(([id]) => id));
}

/** Reads the pictures uploaded to `pr`'s description, with the login: a function from a picture's address to
 *  its file, kept under IMAGES: `{ src, w, h }`, `src` under the app's home (for `image()`), the size as
 *  `file` reads it. */
export function imagesOf(pr) {
  let signed = null;
  return async (url) => imageFile(url, hostOf(url) === "github.com" ? null : (await (signed ??= signedPictures(pr))).get(url.split("/").pop()));
}

// `open`: an address anyone may read it at (null: read `url` itself with the login).
async function imageFile(url, open) {
  if (open === undefined) throw new Error(L("GitHub の本文に画像が見つかりません", "The picture is not in the description on GitHub"));
  const r = await exec("sh", ["-c", fetchOnce(open ? 'curl -sfL --max-time 60 "$1"' : 'gh api "$1"'), "sh", open ?? url, `${appHome()}/${IMAGES}/${url.split("/").slice(3).join("_")}`], { timeout: 60000 });
  if (r.code !== 0) throw new Error((r.stderr.trim().split("\n")[0] || `exit ${r.code}`).slice(0, 200));
  const [file, kind = ""] = r.stdout.trim().split("\n");
  // The last "W x H" (a JPEG's density comes before its size).
  const size = [...kind.matchAll(/(\d+) ?x ?(\d+)/g)].pop();
  if (!size) throw new Error(L(`画像の大きさが分かりません（${kind.slice(0, 60)}）`, `Unknown picture size (${kind.slice(0, 60)})`));
  return { src: `${IMAGES}/${file.split("/").pop()}`, w: Number(size[1]), h: Number(size[2]) };
}

/** A pull request's diff. GitHub refuses the whole diff of a very large pull request, so that
 *  case is put together from the per-file patches instead (files without one are named only). */
export async function prDiff(pr, stage) {
  try {
    return await gh(["pr", "diff", pr.url], 120000);
  } catch (e) {
    if (!/406|maximum number of (files|lines)|too_large/i.test(String(e?.message ?? e))) throw e;
    stage(L("大きな PR のため、ファイルごとの差分を集めています…", "A large pull request: gathering the diff file by file…"));
    const out = await api(hostOf(pr.url), ["--paginate", `repos/${pr.repo}/pulls/${pr.number}/files?per_page=100`, "--jq", ".[] | {filename, patch, status, from: .previous_filename}"], 180000);
    // A file GitHub gives no patch for (binary, or too large) comes with no lines; the screen says so.
    return out.split("\n").filter(Boolean).map((line) => {
      const f = JSON.parse(line);
      const head = { added: "\nnew file mode 100644", removed: "\ndeleted file mode 100644", renamed: `\nrename from ${f.from}\nrename to ${f.filename}` }[f.status] ?? "";
      return `diff --git a/${f.from ?? f.filename} b/${f.filename}${head}${f.patch ? `\n${f.patch}` : ""}`;
    }).join("\n");
  }
}

const VIEWED = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    id
    files(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { path viewerViewedState } } } } }`;

/** The files you marked Viewed on GitHub: `{ id, viewed: Set<path> }`, `id` being the pull
 *  request's node id (for `setViewed`). A file changed since you marked it is not Viewed any more,
 *  as on GitHub. */
export async function viewedFiles(pr) {
  const [owner, name] = pr.repo.split("/");
  const viewed = new Set();
  let id = null, after = null;
  for (let page = 0; page < 40; page++) {
    const args = ["graphql", "-f", `query=${VIEWED}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${pr.number}`];
    if (after) args.push("-f", `after=${after}`);
    const data = JSON.parse(await api(hostOf(pr.url), args)).data.repository.pullRequest;
    id = data.id;
    for (const f of data.files.nodes) if (f.viewerViewedState === "VIEWED") viewed.add(f.path);
    if (!data.files.pageInfo.hasNextPage) break;
    after = data.files.pageInfo.endCursor;
  }
  return { id, viewed };
}

const MARK = `mutation($id: ID!, $path: String!) { markFileAsViewed(input: { pullRequestId: $id, path: $path }) { clientMutationId } }`;
const UNMARK = `mutation($id: ID!, $path: String!) { unmarkFileAsViewed(input: { pullRequestId: $id, path: $path }) { clientMutationId } }`;

/** Marks one file of the pull request (`prId`, viewedFiles') Viewed on GitHub, or takes the mark off. Seen by you alone. */
export async function setViewed(pr, prId, path, on) {
  await api(hostOf(pr.url), ["graphql", "-f", `query=${on ? MARK : UNMARK}`, "-f", `id=${prId}`, "-f", `path=${path}`]);
}

const THREADS = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    reviewThreads(first: 100) { nodes { id isResolved viewerCanResolve viewerCanUnresolve comments(first: 100) { nodes { databaseId } } } }
    commits(first: 100) { nodes { commit { oid parents(first: 1) { totalCount } } } }
    reviews(last: 100) { nodes { author { login avatarUrl } } }
    comments(last: 100) { nodes { author { login avatarUrl } } } } } }`;
const REPLY = `mutation($review: ID!, $thread: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewId: $review, pullRequestReviewThreadId: $thread, body: $body }) { comment { id } } }`;

/** Posts one review on the pull request: `event` is "COMMENT" or "APPROVE", `comments` are
 *  `{ path, line, side, body }` on lines of the diff at `pr.sha`, `replies` are `{ to, body }`
 *  where `to` is the id of a comment in the thread answered. All of it or nothing: with replies
 *  the review is first made pending (seen by you alone), the replies are added to it, and only
 *  then is it submitted; when a step fails the pending review is deleted again. */
export async function submitReview(pr, { event, body, comments, replies = [] }) {
  const dir = `${appHome()}/data/pr-review`, host = hostOf(pr.url);
  await fs.mkdir(dir, { recursive: true });
  const post = async (path, payload) => {
    const file = `${dir}/review-${Date.now()}.json`;
    await fs.writeFile(file, JSON.stringify(payload));
    try { return JSON.parse(await api(host, ["--method", "POST", path, "--input", file], 60000)); } finally { await fs.unlink(file); }
  };
  const reviews = `repos/${pr.repo}/pulls/${pr.number}/reviews`;
  if (!replies.length) return post(reviews, { commit_id: pr.sha, event, body, comments });

  // Which thread each answered comment is in (a reply is added to a thread, not to a comment).
  const [owner, name] = pr.repo.split("/");
  const found = JSON.parse(await api(host, ["graphql", "-f", `query=${THREADS}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${pr.number}`]));
  const threadOf = new Map();
  for (const t of found.data.repository.pullRequest.reviewThreads.nodes) for (const c of t.comments.nodes) threadOf.set(c.databaseId, t.id);
  const gone = replies.filter((r) => !threadOf.has(r.to)).length;
  if (gone) throw new Error(L(`返信先のコメントが ${gone} 件、GitHub に見つかりません（削除されたか、スレッドが多すぎます）。何も送っていません。`, `${gone} comment(s) you reply to are not on GitHub (deleted, or too many threads). Nothing was sent.`));

  const pending = await post(reviews, { commit_id: pr.sha, body, comments });
  try {
    for (const r of replies) await api(host, ["graphql", "-f", `query=${REPLY}`, "-f", `review=${pending.node_id}`, "-f", `thread=${threadOf.get(r.to)}`, "-f", `body=${r.body}`]);
    return await post(`${reviews}/${pending.id}/events`, { event, body });
  } catch (e) {
    // Nothing has gone out yet: a pending review is yours alone. It is taken back so the next try starts clean.
    const undone = await api(host, ["--method", "DELETE", `${reviews}/${pending.id}`]).then(() => true, () => false);
    throw new Error(`${String(e?.message ?? e)}${undone ? L("（送信前の下書きレビューは取り消しました。何も送られていません）", " (the pending review was deleted; nothing was sent)") : L("（GitHub に、あなただけに見える送信前のレビューが残っているかもしれません）", " (a pending review only you can see may be left on GitHub)")}`);
  }
}

/** Answers a review comment on its own, at once, outside any review: a reply in the thread whose first
 *  comment has the id `to` (GitHub takes replies to a thread's first comment only). Everyone sees it. */
export async function postReply(pr, to, body) {
  return JSON.parse(await api(hostOf(pr.url), ["--method", "POST", `repos/${pr.repo}/pulls/${pr.number}/comments/${to}/replies`, "-f", `body=${body}`], 60000));
}

const SETTLE = `mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { clientMutationId } }`;
const UNSETTLE = `mutation($id: ID!) { unresolveReviewThread(input: { threadId: $id }) { clientMutationId } }`;

/** Resolves a review thread (`thread`, prDetail's), or takes that back. Everyone sees it. */
export async function setResolved(pr, thread, on) {
  await api(hostOf(pr.url), ["graphql", "-f", `query=${on ? SETTLE : UNSETTLE}`, "-f", `id=${thread}`]);
}

/** Deletes one of the pull request's line comments (GitHub lets only its author do it). */
export async function deleteComment(pr, id) {
  await api(hostOf(pr.url), ["--method", "DELETE", `repos/${pr.repo}/pulls/comments/${id}`], 60000);
}

/** Rewrites one of the pull request's line comments (GitHub lets only its author do it). */
export async function editComment(pr, id, body) {
  await api(hostOf(pr.url), ["--method", "PATCH", `repos/${pr.repo}/pulls/comments/${id}`, "-f", `body=${body}`], 60000);
}

/** The login `gh` is signed in as on `host`: whose comments are yours there. */
export async function viewerLogin(host) {
  return (await api(host, ["user", "--jq", ".login"])).trim();
}

/** The commit the pull request's diff is taken from: where its branch left the base branch (GitHub's
 *  diff of a pull request is against this merge base, not the base branch's latest commit). */
export async function mergeBase(pr) {
  const sha = (await api(hostOf(pr.url), [`repos/${pr.repo}/compare/${encodeURIComponent(pr.base)}...${pr.sha}`, "--jq", ".merge_base_commit.sha"], 60000)).trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(L("PR の分岐元のコミットが分かりませんでした", "Could not find the commit the pull request branched from"));
  return sha;
}

/** Where each pull request's first-pass review was posted in Slack: a Map from the pull request's
 *  URL to its thread's URL. Read from `data/pr-review/slack-threads.jsonl`, one
 *  `{"pr": "...", "thread": "..."}` per line (a later line for the same pull request wins);
 *  the review bot appends to it. Lines that aren't that are skipped. */
export async function slackThreads() {
  const text = await readTextFile(`${appHome()}/data/pr-review/slack-threads.jsonl`);
  const map = new Map();
  for (const line of (text ?? "").split("\n")) {
    if (!line.trim()) continue;
    let row = null;
    try { row = JSON.parse(line); } catch { continue; }
    if (typeof row?.pr === "string" && /^https:\/\/[\w.-]+\.slack\.com\/archives\//.test(row?.thread ?? "")) map.set(row.pr.replace(/\/+$/, ""), row.thread);
  }
  return map;
}
