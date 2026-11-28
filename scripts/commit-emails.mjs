// CI check that every commit of a pull request has an anonymous author and committer email
// (.github/workflows/commit-emails.yml). A commit made by hand would otherwise carry the email from
// the machine's `git config` into the public history. Only the PR's own commits are read.
//
// Allowed: any address at users.noreply.github.com (`login@`, `id+login@`, bots such as
// `49699333+dependabot[bot]@`), noreply@anthropic.com and noreply@github.com. Case does not matter.
// The addresses themselves are never printed: a failure names only the short SHA and which address
// (author or committer). The author can see the address with `git log` on their own machine.
//
// This file is a guard file (GUARD_FILES in scripts/guard-check.mjs). The workflow runs on
// pull_request_target and runs this file from the default branch, never the PR's code, so a PR
// cannot weaken the check that judges it.
//
// It uses only Node's standard library and the global fetch: CI runs it without `npm ci`.

import { pathToFileURL } from 'node:url';

const API = 'https://api.github.com';
const PER_PAGE = 100;

/**
 * @typedef {typeof globalThis.fetch} Fetch
 */

const ALLOWED = [
  /^[^@\s]+@users\.noreply\.github\.com$/i,
  /^noreply@anthropic\.com$/i,
  /^noreply@github\.com$/i,
];

/**
 * @param {unknown} email
 * @returns {boolean}
 */
export function isAnonymousEmail(email) {
  return typeof email === 'string' && ALLOWED.some((pattern) => pattern.test(email));
}

/**
 * The first 7 characters of the SHA, hex only, so nothing else from the API reaches the log.
 * @param {unknown} sha
 * @returns {string}
 */
function shortSha(sha) {
  const hex = typeof sha === 'string' ? /^[0-9a-f]{7}/i.exec(sha) : null;
  return hex === null ? '(unknown SHA)' : hex[0];
}

/**
 * @param {unknown} item
 * @param {'author' | 'committer'} role
 * @returns {unknown}
 */
function emailOf(item, role) {
  const commit = /** @type {{ commit?: Record<string, { email?: unknown } | null> } | null} */ (
    item
  )?.commit;
  return commit?.[role]?.email;
}

const ROLES = /** @type {const} */ (['author', 'committer']);

const HOW_TO_FIX =
  'To fix it: set `git config user.email` to your GitHub noreply address (`<ID>+<login>@users.noreply.github.com`, under Settings > Emails on GitHub), ' +
  'recreate the commits with `git commit --amend --reset-author` (for older commits, mark them edit in `git rebase -i` and do the same), and push again. ' +
  'Check the addresses locally with `git log --format="%h %ae %ce"`';

/**
 * @param {readonly unknown[]} commits the items of the PR commits API
 * @returns {{ ok: boolean, messages: string[] }}
 */
export function decideCommitEmails(commits) {
  /** @type {string[]} */
  const hits = [];
  for (const item of commits) {
    const sha = shortSha(/** @type {{ sha?: unknown } | null} */ (item)?.sha);
    for (const role of ROLES) {
      if (!isAnonymousEmail(emailOf(item, role))) {
        hits.push(`Commit ${sha}: the ${role} email is not an anonymous address`);
      }
    }
  }
  if (hits.length > 0) return { ok: false, messages: [...hits, HOW_TO_FIX] };
  return {
    ok: true,
    messages: [
      `The author and committer emails of ${String(commits.length)} commits are anonymous addresses`,
    ],
  };
}

/**
 * The commits API stops at 250 commits. If it did not return them all, the check cannot tell.
 * @param {readonly unknown[]} commits
 * @param {number} expected
 * @returns {{ ok: boolean, message: string }}
 */
export function checkCommitCount(commits, expected) {
  if (commits.length !== expected) {
    return {
      ok: false,
      message: `Could not read every commit of the PR (read ${String(commits.length)}, the PR has ${String(expected)}). Split the PR`,
    };
  }
  return { ok: true, message: `Read ${String(expected)} commits of the PR` };
}

/**
 * Every commit of a pull request, following the pages until one has fewer than PER_PAGE items.
 * @param {{ token: string, repository: string, number: string | number, fetch: Fetch }} input
 * @returns {Promise<unknown[]>}
 */
export async function listPullCommits({ token, repository, number, fetch }) {
  /** @type {unknown[]} */
  const items = [];
  for (let page = 1; ; page++) {
    const url = `${API}/repos/${repository}/pulls/${String(number)}/commits?per_page=${String(PER_PAGE)}&page=${String(page)}`;
    const response = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!response.ok) {
      throw new Error(`GET ${url} failed: ${String(response.status)} ${response.statusText}`);
    }
    const batch = /** @type {unknown} */ (await response.json());
    if (!Array.isArray(batch)) throw new Error(`GET ${url} did not return a list`);
    items.push(...batch);
    if (batch.length < PER_PAGE) return items;
  }
}

/**
 * @param {string} name
 * @param {string | undefined} value
 * @returns {string}
 */
function required(name, value) {
  if (value === undefined || value === '')
    throw new Error(`The environment variable ${name} is missing`);
  return value;
}

/**
 * The check. It never throws and never exits: it returns the outcome for main to print.
 * @param {{ env: Record<string, string | undefined>, fetch: Fetch }} input
 * @returns {Promise<{ ok: boolean, messages: string[] }>}
 */
export async function runCommitEmails({ env, fetch }) {
  try {
    const token = required('GITHUB_TOKEN', env.GITHUB_TOKEN);
    const repository = required('GITHUB_REPOSITORY', env.GITHUB_REPOSITORY);
    const number = required('PR_NUMBER', env.PR_NUMBER);
    const expected = Number(required('PR_COMMITS', env.PR_COMMITS));
    if (!Number.isInteger(expected) || expected < 0) {
      throw new Error('PR_COMMITS must be a whole number, 0 or more');
    }

    const commits = await listPullCommits({ token, repository, number, fetch });
    const count = checkCommitCount(commits, expected);
    if (!count.ok) return { ok: false, messages: [count.message] };
    return decideCommitEmails(commits);
  } catch (error) {
    return { ok: false, messages: [error instanceof Error ? error.message : String(error)] };
  }
}

async function main() {
  const result = await runCommitEmails({ env: process.env, fetch: globalThis.fetch });
  for (const message of result.messages) {
    console.log(result.ok ? message : `::error::${message}`);
  }
  if (!result.ok) process.exitCode = 1;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  await main();
}
