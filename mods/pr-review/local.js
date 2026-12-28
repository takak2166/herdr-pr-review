// A branch worked on in a folder here, before it is a pull request, read in a pull request's place: the
// same record and the same functions as github.js, from the folder's git (local.sh). What is reviewed is
// all that is in the folder, committed or not: changes not committed are read as one more commit.

import { exec, appHome } from "herdr";
import { gitDiff } from "./code.js";
import { L } from "./i18n.js";

async function script(...args) {
  const r = await exec("sh", [`${appHome()}/mods/pr-review/local.sh`, ...args], { timeout: 60000 });
  if (r.code !== 0) throw new Error((r.stderr.trim().split("\n")[0] || `local.sh: exit ${r.code}`).slice(0, 200));
  return r.stdout;
}
async function git(pr, ...args) {
  const r = await exec("git", ["-C", pr.dir, ...args], { timeout: 60000 });
  if (r.code !== 0) throw new Error(`git ${args[0]}: ${r.stderr.trim().split("\n")[0]}`);
  return r.stdout;
}

const uncommitted = (n) => L(`コミットしていない変更 ${n} 件`, `${n} file(s) not committed`);

// A line of local.sh's `row` as a pull request's record (github.js's slim). `baseSha` is where the branch left its
// base, `changed` how many files are not committed, `stamp` what is in the folder: another one says it changed.
function record(line) {
  const [dir, branch, base, baseSha, sha, at, newest, changed, ahead, origin, title] = line.split("\t");
  const [, host, repo] = /^(?:\w+:\/\/)?(?:[^@/]*@)?([^:/]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/.exec(origin) ?? [];
  const time = new Date(Number(newest) ? Number(newest) * 1000 : at).toISOString();
  return {
    local: true, dir, url: `file://${dir}#${branch}`, web: host ? `https://${host}/${repo}` : null, baseSha, sha,
    changed: Number(changed), ahead: Number(ahead), stamp: [branch, sha, newest, changed].join(" "),
    title: Number(ahead) ? title : uncommitted(changed), number: null, state: "OPEN", draft: false, bot: false, author: "", mine: true,
    repo: repo ?? dir.split("/").pop(), repoName: (repo ?? dir).split("/").pop(), head: branch || "(HEAD)",
    base: base.replace(/^origin\//, "") || L("最後のコミット", "the last commit"), defaultBranch: null,
    updatedAt: time, createdAt: time, pushedAt: time, add: 0, del: 0, files: 0, decision: null, ci: null, labels: [], assignees: [], reviewers: [], myReview: null,
  };
}

/** The branches here with something to review, moved in the last two weeks; `folders`: ones whose repositories are looked in too. */
export async function branches(folders) {
  return (await script("list", ...folders)).split("\n").filter(Boolean).map(record).filter((pr) => pr.head !== "(HEAD)" && (pr.ahead || pr.changed));
}

/** What a folder's branch is now, without its uncommitted changes (they are only counted: see `stamp`). */
export async function glance(dir) {
  const line = (await script("row", dir)).trimEnd();
  if (!line) throw new Error(L(`git のフォルダではありません: ${dir}`, `Not a git folder: ${dir}`));
  return record(line);
}

/** The folder's branch to review: `sha` has the uncommitted changes too. */
export async function branchAt(dir) {
  const pr = await glance(dir);
  pr.sha = (await script("snapshot", dir)).trim();
  const [, files, add, del] = /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/.exec(await git(pr, "diff", "--shortstat", "-M", pr.baseSha, pr.sha)) ?? [];
  return { ...pr, files: Number(files ?? 0), add: Number(add ?? 0), del: Number(del ?? 0) };
}

export async function prDetail(pr) {
  const out = await git(pr, "log", "--reverse", "--topo-order", "--format=%H%x1f%P%x1f%an%x1f%cI%x1f%s%x1f%B%x1e", `${pr.baseSha}..${pr.sha}`);
  const all = out.split("\x1e").map((x) => x.trimStart().split("\x1f")).filter((x) => x.length > 1).map(([oid, parents, author, at, title, body]) => ({ oid, merge: parents.includes(" "), author, at, title, body: body.trim() }));
  // The commit of what isn't committed (local.sh's snapshot) is the last one, by nobody.
  const own = pr.changed ? all.slice(0, -1) : all;
  if (pr.changed && all.length) Object.assign(all.at(-1), { title: uncommitted(pr.changed), author: "", at: pr.updatedAt });
  return {
    body: own.length === 1 ? own[0].body : own.map((c) => `### ${c.body}`).join("\n\n"),
    commits: all.map(({ body, ...c }) => c), avatars: {}, mergeable: null, mergeState: null, reviews: [], comments: [], checks: [], threads: [],
  };
}

export const prDiff = (pr) => gitDiff(pr.dir, pr.baseSha, pr.sha);

// The files marked Viewed: by branch, each with what was in it then (its blob), kept on this computer.
const KEY = "viewed-local";
const marks = () => JSON.parse(localStorage.getItem(KEY) ?? "{}");

/** As on GitHub, a file changed since it was marked is not Viewed any more. `id` is what setViewed marks: each file's blob. */
export async function viewedFiles(pr) {
  const id = new Map(), out = (await git(pr, "diff", "--raw", "--no-abbrev", "-M", "-z", pr.baseSha, pr.sha)).split("\0");
  for (let i = 0; i + 1 < out.length;) {
    const [, , , blob, how] = out[i].split(" "), moved = /^[RC]/.test(how);
    id.set(out[i + (moved ? 2 : 1)], blob);
    i += moved ? 3 : 2;
  }
  const kept = marks()[pr.url] ?? {};
  return { id, viewed: new Set([...id.keys()].filter((path) => kept[path] === id.get(path))) };
}

export async function setViewed(pr, blobs, path, on) {
  const all = marks(), kept = (all[pr.url] ??= {});
  if (on) kept[path] = blobs.get(path); else delete kept[path];
  localStorage.setItem(KEY, JSON.stringify(all));
}
