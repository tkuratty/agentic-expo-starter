// CI checks for pull requests (.github/workflows/guard-files.yml).
//
// - `guard`: a PR that changes a guard file fails until a person adds the HUMAN_CHECKED_LABEL label.
//   A push (synchronize), a reopen or a new base branch removes the label first, before reading
//   anything (the labels included), so a run that breaks later cannot keep a stale label. That run
//   then stops a guard file change whatever the labels say; the person looks again and adds the
//   label, and the `labeled` run passes. It still reads the labels and fails if it cannot.
//   The same job also checks that the PR body links an issue (`Closes #<number>`), for every PR,
//   guard files or not. A failure says which of the two failed, or both.
// - `reviewed-sha`: the PR body must name the reviewed commit, and it must be the PR's HEAD.
//
// This file is itself a guard file. The workflow runs on pull_request_target and runs this file
// from the default branch, never the PR's code, so a PR cannot weaken the check that judges it.
//
// It uses only Node's standard library and the global fetch: CI runs it without `npm ci`.

import { pathToFileURL } from 'node:url';

// The label a person adds on GitHub after reviewing a guard file change. Rename it here, and in
// the docs that name it, to use another label.
export const HUMAN_CHECKED_LABEL = 'human-approved';

// The only list of guard files. A trailing `/**` means everything under that directory.
// The `paths` of .github/workflows/ci.yml list the same files (scripts/__tests__/workflows.test.ts).
export const GUARD_FILES = [
  '.github/workflows/**',
  '.claude/settings.json',
  'scripts/dev-env.mjs',
  'scripts/guard-check.mjs',
  'scripts/docs-only.mjs',
  'scripts/commit-emails.mjs',
];

const API = 'https://api.github.com';
const PER_PAGE = 100;

/**
 * @typedef {{ filename: string, previous_filename?: string, status: string }} PullFile
 * @typedef {typeof globalThis.fetch} Fetch
 */

/**
 * @param {string} path
 * @returns {boolean}
 */
export function isGuardPath(path) {
  return GUARD_FILES.some((pattern) =>
    pattern.endsWith('/**') ? path.startsWith(pattern.slice(0, -2)) : path === pattern,
  );
}

/**
 * Both the new and the old name count, so moving a guard file away or deleting it is a change too.
 * @param {readonly PullFile[]} files
 * @returns {boolean}
 */
export function guardFilesChanged(files) {
  return files.some(
    (file) =>
      isGuardPath(file.filename) ||
      (file.previous_filename !== undefined && isGuardPath(file.previous_filename)),
  );
}

/**
 * The label only counts for the commits and the base the person looked at. A new commit
 * (synchronize), a reopen or a new base branch takes it away. Commit dates and push times are not
 * compared: they can be set by whoever pushes. This needs neither the labels nor the file list, so
 * the label comes off even when reading them fails.
 * @param {{ action: string, baseChanged?: boolean }} input
 * @returns {boolean}
 */
export function shouldRemoveLabel({ action, baseChanged = false }) {
  return action === 'synchronize' || action === 'reopened' || baseChanged;
}

/**
 * A run that removed the label stops a guard file change whatever the labels say: a label read right
 * after the DELETE may still show, and a label added again starts its own `labeled` run.
 * @param {{ action: string, baseChanged?: boolean, labels: readonly string[], files: readonly PullFile[] }} input
 * @returns {{ ok: boolean, removeLabel: boolean, message: string }}
 */
export function decideGuard({ action, baseChanged = false, labels, files }) {
  const removeLabel = shouldRemoveLabel({ action, baseChanged });
  if (!guardFilesChanged(files)) {
    return { ok: true, removeLabel, message: 'No guard file changed' };
  }
  const label = `"${HUMAN_CHECKED_LABEL}"`;
  if (removeLabel) {
    const what = baseChanged ? 'the base branch changed' : action;
    return {
      ok: false,
      removeLabel,
      message: `This PR changes guard files. The PR changed (${what}), so the ${label} label was removed (nothing was done if it was not there). Review the PR again and add the label again`,
    };
  }
  if (!labels.includes(HUMAN_CHECKED_LABEL)) {
    return {
      ok: false,
      removeLabel,
      message: `This PR changes guard files. It cannot be merged until a person reviews it and adds the ${label} label`,
    };
  }
  return {
    ok: true,
    removeLabel,
    message: `A person reviewed the guard file changes (${label} label)`,
  };
}

// The words GitHub reads as closing an issue: (close[sd]?|fix(e[sd])?|resolve[sd]?) +#[0-9]+, any
// case. Only spaces between the word and `#`, so the match never crosses a line.
const LINKED_ISSUE = /(close[sd]?|fix(e[sd])?|resolve[sd]?) +#[0-9]+/i;

/**
 * Every change starts from an issue: the PR body must say `Closes #<number>` (or Fixes / Resolves).
 * @param {string | null | undefined} body
 * @returns {{ ok: boolean, message: string }}
 */
export function decideLinkedIssue(body) {
  if (LINKED_ISSUE.test(body ?? '')) {
    return { ok: true, message: 'The PR links an issue' };
  }
  return {
    ok: false,
    message: "Write 'Closes #<issue number>' in the PR body. Every change starts from an issue",
  };
}

const REVIEWED_COMMIT = 'Reviewed commit';

/**
 * On each line that mentions the reviewed commit, the first SHA after those words. Other hex on the
 * line (an earlier SHA, a date) is not read. The template's `<SHA>` is not a SHA.
 * @param {string | null | undefined} body
 * @returns {string[]}
 */
export function extractReviewedShas(body) {
  return (body ?? '').split(/\r?\n/).flatMap((line) => {
    const at = line.indexOf(REVIEWED_COMMIT);
    if (at === -1) return [];
    const sha = /\b[0-9a-f]{7,40}\b/i.exec(line.slice(at + REVIEWED_COMMIT.length));
    return sha === null ? [] : [sha[0]];
  });
}

/**
 * @param {{ body: string | null | undefined, headSha: string }} input
 * @returns {{ ok: boolean, message: string }}
 */
export function decideReviewedSha({ body, headSha }) {
  const shas = extractReviewedShas(body);
  if (shas.length === 0) {
    return {
      ok: false,
      message: `Write the SHA of the commit the review passed after "Reviewed commit:" in the PR body (the PR's HEAD: ${headSha})`,
    };
  }
  const head = headSha.toLowerCase();
  const stale = shas.filter((sha) => !head.startsWith(sha.toLowerCase()));
  if (stale.length > 0) {
    return {
      ok: false,
      message: `The reviewed commit (${stale.join(', ')}) is not the PR's HEAD (${headSha}). Review the HEAD commit and fix the SHA in the body`,
    };
  }
  return { ok: true, message: `The reviewed commit is the PR's HEAD (${headSha})` };
}

/**
 * @param {string} token
 */
function headers(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

/**
 * Every item of a paginated GitHub list, following the pages until one has fewer than PER_PAGE items.
 * @param {{ token: string, path: string, fetch: Fetch }} input
 * @returns {Promise<unknown[]>}
 */
async function listPages({ token, path, fetch }) {
  /** @type {unknown[]} */
  const items = [];
  for (let page = 1; ; page++) {
    const url = `${API}${path}?per_page=${String(PER_PAGE)}&page=${String(page)}`;
    const response = await fetch(url, { headers: headers(token) });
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
 * All files of a pull request.
 * @param {{ token: string, repository: string, number: string | number, fetch: Fetch }} input
 * @returns {Promise<PullFile[]>}
 */
export async function listPullFiles({ token, repository, number, fetch }) {
  const path = `/repos/${repository}/pulls/${String(number)}/files`;
  return /** @type {PullFile[]} */ (await listPages({ token, path, fetch }));
}

/**
 * The labels the PR has now. The event's copy can be stale: a label removed by an earlier run, or
 * added after the event, would not show there.
 * @param {{ token: string, repository: string, number: string | number, fetch: Fetch }} input
 * @returns {Promise<string[]>}
 */
export async function listLabels({ token, repository, number, fetch }) {
  const path = `/repos/${repository}/issues/${String(number)}/labels`;
  const labels = await listPages({ token, path, fetch });
  return labels.map((label) => {
    const name = /** @type {{ name?: unknown } | null} */ (label)?.name;
    if (typeof name !== 'string') throw new Error(`${path} returned a label without a name`);
    return name;
  });
}

/**
 * The files API stops at 3000 files. If it did not return them all, the check cannot tell.
 * @param {readonly PullFile[]} files
 * @param {number} changedFiles
 * @returns {{ ok: boolean, message: string }}
 */
export function checkFileCount(files, changedFiles) {
  if (files.length !== changedFiles) {
    return {
      ok: false,
      message: `Could not read every changed file (read ${String(files.length)}, the PR has ${String(changedFiles)}). Split the PR`,
    };
  }
  return { ok: true, message: `Read ${String(changedFiles)} changed files` };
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

const REMOVE_ATTEMPTS = 3;
const REMOVE_RETRY_MS = 2000;

/** @param {number} ms */
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * DELETE the label, a few times if it does not work. 404 means it is not there, which is what we want.
 * @param {{ token: string, repository: string, number: string, fetch: Fetch, sleep: (ms: number) => Promise<unknown> }} input
 * @returns {Promise<string | undefined>} why it failed, or undefined when the label is off
 */
async function removeLabel({ token, repository, number, fetch, sleep }) {
  const url = `${API}/repos/${repository}/issues/${number}/labels/${encodeURIComponent(HUMAN_CHECKED_LABEL)}`;
  let why = '';
  for (let attempt = 1; attempt <= REMOVE_ATTEMPTS; attempt++) {
    if (attempt > 1) await sleep(REMOVE_RETRY_MS);
    try {
      const response = await fetch(url, { method: 'DELETE', headers: headers(token) });
      if (response.ok || response.status === 404) return undefined;
      why = `${String(response.status)} ${response.statusText}`;
    } catch (error) {
      why = String(error);
    }
  }
  return `Could not remove the ${HUMAN_CHECKED_LABEL} label after ${String(REMOVE_ATTEMPTS)} attempts (${why})`;
}

/**
 * The guard file half of the `guard` job. It never throws: it returns the outcome.
 * When the label has to come off, the DELETE goes first, before any read that can fail, so a broken
 * run cannot keep a stale label. Labels are then read from the API, not the event.
 * @param {{ env: Record<string, string | undefined>, fetch: Fetch, sleep: (ms: number) => Promise<unknown> }} input
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
async function checkGuardFiles({ env, fetch, sleep }) {
  try {
    const token = required('GITHUB_TOKEN', env.GITHUB_TOKEN);
    const repository = required('GITHUB_REPOSITORY', env.GITHUB_REPOSITORY);
    const number = required('PR_NUMBER', env.PR_NUMBER);
    const action = required('PR_ACTION', env.PR_ACTION);
    const baseChanged = env.PR_BASE_CHANGED === 'true';

    if (shouldRemoveLabel({ action, baseChanged })) {
      const error = await removeLabel({ token, repository, number, fetch, sleep });
      if (error !== undefined) return { ok: false, message: error };
    }

    const labels = await listLabels({ token, repository, number, fetch });

    const changedFiles = Number(required('PR_CHANGED_FILES', env.PR_CHANGED_FILES));
    if (!Number.isInteger(changedFiles)) throw new Error('PR_CHANGED_FILES must be a whole number');
    const files = await listPullFiles({ token, repository, number, fetch });
    const count = checkFileCount(files, changedFiles);
    if (!count.ok) return count;
    const decision = decideGuard({ action, baseChanged, labels, files });
    return { ok: decision.ok, message: decision.message };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The `guard` job: the guard files, then the link to an issue (PR_BODY). It never throws and never
 * exits: it returns the outcome for main to print. When it fails, `messages` holds only the reasons
 * (one or both); when it passes, both messages.
 * @param {{ env: Record<string, string | undefined>, fetch: Fetch, sleep?: (ms: number) => Promise<unknown> }} input
 * @returns {Promise<{ ok: boolean, messages: string[] }>}
 */
export async function runGuard({ env, fetch, sleep = wait }) {
  const outcomes = [await checkGuardFiles({ env, fetch, sleep }), decideLinkedIssue(env.PR_BODY)];
  const failed = outcomes.filter((outcome) => !outcome.ok);
  const shown = failed.length > 0 ? failed : outcomes;
  return { ok: failed.length === 0, messages: shown.map((outcome) => outcome.message) };
}

/**
 * @param {string} message
 */
function fail(message) {
  console.log(`::error::${message}`);
  process.exitCode = 1;
}

function runReviewedSha() {
  const decision = decideReviewedSha({
    body: process.env.PR_BODY,
    headSha: required('PR_HEAD_SHA', process.env.PR_HEAD_SHA),
  });
  if (decision.ok) console.log(decision.message);
  else fail(decision.message);
}

/**
 * @param {string | undefined} command
 */
async function main(command) {
  try {
    if (command === 'guard') {
      const result = await runGuard({ env: process.env, fetch: globalThis.fetch });
      for (const message of result.messages) {
        console.log(result.ok ? message : `::error::${message}`);
      }
      if (!result.ok) process.exitCode = 1;
    } else if (command === 'reviewed-sha') runReviewedSha();
    else fail(`Usage: node scripts/guard-check.mjs guard|reviewed-sha (${String(command)})`);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  await main(process.argv[2]);
}
