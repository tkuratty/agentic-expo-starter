import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import {
  checkFileCount,
  decideGuard,
  decideLinkedIssue,
  decideReviewedSha,
  extractReviewedShas,
  guardFilesChanged,
  HUMAN_CHECKED_LABEL,
  isGuardPath,
  listLabels,
  listPullFiles,
  runGuard,
  shouldRemoveLabel,
} from '../guard-check.mjs';
import { runScript } from './run-script';

// The CI check that stops PRs changing the guard files until a person approves them.
const ROOT = join(import.meta.dirname, '..', '..');

type PullFile = { filename: string; previous_filename?: string; status: string };

const modified = (filename: string): PullFile => ({ filename, status: 'modified' });
const ci = modified('.github/workflows/ci.yml');
const app = modified('src/domain/counter.ts');

// The label that a person adds on GitHub, and that the docs name.
it('calls the label human-approved', () => {
  expect(HUMAN_CHECKED_LABEL).toBe('human-approved');
});

const HEADERS = {
  Accept: 'application/vnd.github+json',
  Authorization: 'Bearer t0k',
  'X-GitHub-Api-Version': '2022-11-28',
};

describe('isGuardPath', () => {
  it.each([
    '.github/workflows/ci.yml',
    '.github/workflows/sub/x.yml',
    '.claude/settings.json',
    'scripts/dev-env.mjs',
    'scripts/guard-check.mjs',
    'scripts/commit-emails.mjs',
  ])('guards %s', (path) => {
    expect(isGuardPath(path)).toBe(true);
  });

  it.each([
    '.claude/settings.local.json',
    'scripts/dev-env.mjs.bak',
    'scripts/guard-check.mjs.orig',
    'x/scripts/dev-env.mjs',
    '.github/workflows',
    '.github/workflowsx/ci.yml',
    '.github/ISSUE_TEMPLATE/bug.yml',
    'docs/ci.yml',
    'src/domain/counter.ts',
  ])('does not guard %s', (path) => {
    expect(isGuardPath(path)).toBe(false);
  });
});

describe('guardFilesChanged', () => {
  it('looks at the old name of a renamed file', () => {
    const renamed = {
      filename: 'docs/ci.yml',
      previous_filename: '.github/workflows/ci.yml',
      status: 'renamed',
    };
    expect(guardFilesChanged([renamed])).toBe(true);
  });

  it('looks at the new name of a renamed file', () => {
    const renamed = {
      filename: '.github/workflows/new.yml',
      previous_filename: 'docs/new.yml',
      status: 'renamed',
    };
    expect(guardFilesChanged([renamed])).toBe(true);
  });

  it('counts a removed guard file', () => {
    expect(guardFilesChanged([{ filename: 'scripts/dev-env.mjs', status: 'removed' }])).toBe(true);
  });

  it('is false when no guard file is touched', () => {
    expect(guardFilesChanged([app, modified('docs/ci.yml')])).toBe(false);
    expect(guardFilesChanged([])).toBe(false);
  });
});

describe('decideGuard', () => {
  it('passes, and says so, when no guard file changed', () => {
    expect(decideGuard({ action: 'opened', labels: [], files: [app] })).toEqual({
      ok: true,
      removeLabel: false,
      message: 'No guard file changed',
    });
  });

  it('stops a guard file change without the label', () => {
    const decision = decideGuard({ action: 'opened', labels: [], files: [app, ci] });
    expect(decision.ok).toBe(false);
    expect(decision.removeLabel).toBe(false);
    expect(decision.message).toContain(HUMAN_CHECKED_LABEL);
    expect(decision.message).toContain('cannot be merged');
    expect(decision.message).not.toContain('was removed');
  });

  it('stops when only other labels are there', () => {
    const decision = decideGuard({ action: 'labeled', labels: ['bug'], files: [ci] });
    expect(decision.ok).toBe(false);
  });

  it('passes once the user adds the label', () => {
    const decision = decideGuard({ action: 'labeled', labels: [HUMAN_CHECKED_LABEL], files: [ci] });
    expect(decision).toMatchObject({ ok: true, removeLabel: false });
    expect(decision.message).toContain('A person reviewed');
  });

  it.each(['edited', 'opened', 'unlabeled'])('keeps the label on %s', (action) => {
    const decision = decideGuard({ action, labels: ['bug', HUMAN_CHECKED_LABEL], files: [ci] });
    expect(decision).toMatchObject({ ok: true, removeLabel: false });
  });

  it('stops a rename away from the guard files without the label', () => {
    const renamed = {
      filename: 'docs/ci.yml',
      previous_filename: '.github/workflows/ci.yml',
      status: 'renamed',
    };
    expect(decideGuard({ action: 'opened', labels: [], files: [renamed] }).ok).toBe(false);
  });

  it('stops a removed guard file without the label', () => {
    const removed = { filename: '.claude/settings.json', status: 'removed' };
    expect(decideGuard({ action: 'opened', labels: [], files: [removed] }).ok).toBe(false);
  });

  // A pushed commit may carry a date older than the label; dates are not compared at all.
  // The labels given here are the ones read after the DELETE, so the label is gone.
  it('removes the label and stops on a push after the label', () => {
    const decision = decideGuard({ action: 'synchronize', labels: [], files: [ci] });
    expect(decision.ok).toBe(false);
    expect(decision.removeLabel).toBe(true);
    expect(decision.message).toContain('synchronize');
    expect(decision.message).toContain('label was removed');
    expect(decision.message).toContain('add the label again');
  });

  it('removes the label and stops on a reopen', () => {
    const decision = decideGuard({ action: 'reopened', labels: ['bug'], files: [ci] });
    expect(decision.ok).toBe(false);
    expect(decision.removeLabel).toBe(true);
    expect(decision.message).toContain('reopened');
  });

  // The run that removed the label stops a guard file change even when the labels read after the
  // DELETE still show it (stale, or added again: the user's `labeled` run passes it then).
  it.each([
    ['synchronize', false],
    ['reopened', false],
    ['edited', true],
  ] as const)('stops on %s even when the label still shows', (action, baseChanged) => {
    const decision = decideGuard({
      action,
      baseChanged,
      labels: [HUMAN_CHECKED_LABEL],
      files: [ci],
    });
    expect(decision).toMatchObject({ ok: false, removeLabel: true });
    expect(decision.message).toContain('add the label again');
  });

  // The label comes off on synchronize / reopened even when no
  // guard file changed, because removing it must not wait for the file list (which can fail).
  it.each(['opened', 'synchronize', 'reopened', 'labeled'])(
    'passes a PR without guard files on %s, label or not',
    (action) => {
      for (const labels of [[], [HUMAN_CHECKED_LABEL]]) {
        const decision = decideGuard({ action, labels, files: [app] });
        expect(decision.ok).toBe(true);
        expect(decision.removeLabel).toBe(action === 'synchronize' || action === 'reopened');
      }
    },
  );

  it('removes the label and stops when the base branch changed', () => {
    const decision = decideGuard({ action: 'edited', baseChanged: true, labels: [], files: [ci] });
    expect(decision.ok).toBe(false);
    expect(decision.removeLabel).toBe(true);
    expect(decision.message).toContain('base');
    expect(decision.message).not.toContain('edited');
  });

  it('keeps the label on an edit that leaves the base branch', () => {
    const decision = decideGuard({
      action: 'edited',
      baseChanged: false,
      labels: [HUMAN_CHECKED_LABEL],
      files: [ci],
    });
    expect(decision).toMatchObject({ ok: true, removeLabel: false });
  });
});

// Whether to remove depends only on what happened, not on the labels: reading them can fail.
describe('shouldRemoveLabel', () => {
  it.each(['synchronize', 'reopened'])('removes the label on %s', (action) => {
    expect(shouldRemoveLabel({ action, baseChanged: false })).toBe(true);
    expect(shouldRemoveLabel({ action })).toBe(true);
  });

  it('removes the label when the base branch changed', () => {
    expect(shouldRemoveLabel({ action: 'edited', baseChanged: true })).toBe(true);
  });

  it.each(['opened', 'edited', 'labeled', 'unlabeled'])('keeps the label on %s', (action) => {
    expect(shouldRemoveLabel({ action, baseChanged: false })).toBe(false);
    expect(shouldRemoveLabel({ action })).toBe(false);
  });
});

describe('runGuard', () => {
  type Call = { method: string; url: string };
  const filesUrl = '/pulls/7/files?';
  const deleteUrl = `https://api.github.com/repos/o/r/issues/7/labels/${encodeURIComponent(HUMAN_CHECKED_LABEL)}`;

  const env = (overrides: Record<string, string> = {}): Record<string, string> => ({
    GITHUB_TOKEN: 't0k',
    GITHUB_REPOSITORY: 'o/r',
    PR_NUMBER: '7',
    PR_ACTION: 'synchronize',
    PR_CHANGED_FILES: '1',
    PR_BASE_CHANGED: 'false',
    PR_BODY: 'Body\n\nCloses #42\n',
    ...overrides,
  });

  const labelsUrl = 'https://api.github.com/repos/o/r/issues/7/labels?per_page=100&page=1';

  // A fake GitHub API: `labels` answers the labels GET (names, or an HTTP status), `files` the files
  // GET, and `remove` each DELETE in turn. Without `remove`, a DELETE answers 204 when the PR has the
  // label and 404 when it does not. A 2xx DELETE takes the label off what the labels GET answers,
  // unless `stale`: then the GET still shows it, as a read right after the DELETE might.
  function api({
    labels = [HUMAN_CHECKED_LABEL] as string[] | number,
    files = [app] as PullFile[] | number,
    remove = undefined as (number | 'throw')[] | undefined,
    stale = false,
  } = {}) {
    const calls: Call[] = [];
    let current = labels;
    const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });
      if (method === 'DELETE') {
        const has = typeof current !== 'number' && current.includes(HUMAN_CHECKED_LABEL);
        const status =
          remove === undefined ? (has ? 204 : 404) : remove.length > 1 ? remove.shift() : remove[0];
        if (status === 'throw' || status === undefined) {
          return Promise.reject(new Error('network down'));
        }
        if (status < 300 && !stale && typeof current !== 'number') {
          current = current.filter((name) => name !== HUMAN_CHECKED_LABEL);
        }
        return Promise.resolve(new Response(status === 204 ? null : '{}', { status }));
      }
      if (url.includes('/labels?')) {
        if (typeof current === 'number') {
          return Promise.resolve(new Response('{}', { status: current }));
        }
        const body = current.map((name, id) => ({ id, name, color: 'ffffff' }));
        return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
      }
      if (typeof files === 'number') return Promise.resolve(new Response('{}', { status: files }));
      return Promise.resolve(new Response(JSON.stringify(files), { status: 200 }));
    });
    const sleep = vi.fn(() => Promise.resolve());
    const deletes = () => calls.filter((c) => c.method === 'DELETE');
    const methods = () => calls.map((c) => c.method);
    const firstGet = () => calls.findIndex((c) => c.url.includes(filesUrl));
    const labelGets = () => calls.filter((c) => c.method === 'GET' && c.url.includes('/labels?'));
    const firstDelete = () => calls.findIndex((c) => c.method === 'DELETE');
    return { fetch, sleep, calls, deletes, methods, firstGet, firstDelete, labelGets };
  }

  // The events that take the label away, as env overrides.
  const changes: [string, Record<string, string>][] = [
    ['synchronize', { PR_ACTION: 'synchronize' }],
    ['reopened', { PR_ACTION: 'reopened' }],
    ['a base change', { PR_ACTION: 'edited', PR_BASE_CHANGED: 'true' }],
  ];

  it.each(changes)(
    'sends the DELETE before any GET on %s, even when the labels GET fails',
    async (_, overrides) => {
      const fake = api({ labels: 500, files: [app] });
      const result = await runGuard({
        env: env(overrides),
        fetch: fake.fetch,
        sleep: fake.sleep,
      });
      expect(result.ok).toBe(false);
      expect(result.messages.join('\n')).toContain('500');
      expect(fake.calls[0]).toEqual({ method: 'DELETE', url: deleteUrl });
      expect(fake.methods()).toEqual(['DELETE', 'GET']);
      expect(fake.labelGets()).toHaveLength(1);
      expect(fake.firstGet()).toBe(-1);
    },
  );

  it.each(changes)(
    'removes the label and stops a guard file change on %s',
    async (_, overrides) => {
      const fake = api({ labels: ['bug', HUMAN_CHECKED_LABEL], files: [ci] });
      const result = await runGuard({ env: env(overrides), fetch: fake.fetch, sleep: fake.sleep });
      expect(result.ok).toBe(false);
      expect(fake.deletes()).toEqual([{ method: 'DELETE', url: deleteUrl }]);
      expect(fake.calls.map((c) => c.method)).toEqual(['DELETE', 'GET', 'GET']);
      expect(fake.calls[1]).toEqual({ method: 'GET', url: labelsUrl });
      expect(fake.firstDelete()).toBeLessThan(fake.firstGet());
      expect(result.messages.join('\n')).toContain('label was removed');
    },
  );

  it.each(changes)(
    'stops a guard file change on %s even when the label still shows after the DELETE',
    async (_, overrides) => {
      const guarded = api({ stale: true, files: [ci] });
      const stopped = await runGuard({
        env: env(overrides),
        fetch: guarded.fetch,
        sleep: guarded.sleep,
      });
      expect(stopped.ok).toBe(false);
      expect(guarded.methods()).toEqual(['DELETE', 'GET', 'GET']);
      expect(guarded.labelGets()).toHaveLength(1);
      expect(stopped.messages.join('\n')).toContain('label was removed');

      const passing = api({ stale: true, files: [app] });
      const ok = await runGuard({
        env: env(overrides),
        fetch: passing.fetch,
        sleep: passing.sleep,
      });
      expect(ok.ok).toBe(true);
    },
  );

  it('removes the label before reading the files, even when the files API fails', async () => {
    const fake = api({ files: 500 });
    const result = await runGuard({ env: env(), fetch: fake.fetch, sleep: fake.sleep });
    expect(result.ok).toBe(false);
    expect(fake.deletes()).toEqual([{ method: 'DELETE', url: deleteUrl }]);
    expect(fake.firstDelete()).toBeLessThan(fake.firstGet());
    expect(fake.calls[fake.firstGet()]?.url).toMatch(filesUrl);
    expect(result.messages.join('\n')).toContain('500');
  });

  it('removes the label even when the file count does not match', async () => {
    const fake = api({ files: [app, ci] });
    const result = await runGuard({
      env: env({ PR_CHANGED_FILES: '3001' }),
      fetch: fake.fetch,
      sleep: fake.sleep,
    });
    expect(result.ok).toBe(false);
    expect(fake.deletes()).toHaveLength(1);
    expect(fake.firstDelete()).toBeLessThan(fake.firstGet());
    expect(result.messages.join('\n')).toContain('3001');
  });

  it('removes the label even when PR_CHANGED_FILES is broken', async () => {
    const fake = api();
    const result = await runGuard({
      env: env({ PR_CHANGED_FILES: 'x' }),
      fetch: fake.fetch,
      sleep: fake.sleep,
    });
    expect(result.ok).toBe(false);
    expect(fake.deletes()).toHaveLength(1);
  });

  it('fails after three attempts, reading nothing, when the label cannot be removed', async () => {
    const fake = api({ remove: [500] });
    const result = await runGuard({ env: env(), fetch: fake.fetch, sleep: fake.sleep });
    expect(result.ok).toBe(false);
    expect(fake.methods()).toEqual(['DELETE', 'DELETE', 'DELETE']);
    expect(fake.sleep).toHaveBeenCalledTimes(2);
    expect(result.messages.join('\n')).toContain('Could not remove');
  });

  it('treats a thrown DELETE as a failed attempt and retries it', async () => {
    const fake = api({ remove: ['throw', 'throw', 204] });
    const result = await runGuard({ env: env(), fetch: fake.fetch, sleep: fake.sleep });
    expect(result.ok).toBe(true);
    expect(fake.deletes()).toHaveLength(3);
  });

  it('retries until the label comes off', async () => {
    const fake = api({ remove: [502, 200] });
    const result = await runGuard({ env: env(), fetch: fake.fetch, sleep: fake.sleep });
    expect(result.ok).toBe(true);
    expect(fake.deletes()).toHaveLength(2);
    expect(fake.sleep).toHaveBeenCalledTimes(1);
  });

  it('counts a 404 (no label to begin with) as removed and goes on', async () => {
    const passing = api({ labels: [] });
    const ok = await runGuard({ env: env(), fetch: passing.fetch, sleep: passing.sleep });
    expect(ok.ok).toBe(true);
    expect(passing.methods()).toEqual(['DELETE', 'GET', 'GET']);
    expect(passing.firstGet()).toBeGreaterThan(-1);

    const guarded = api({ labels: ['bug'], files: [ci] });
    const stopped = await runGuard({ env: env(), fetch: guarded.fetch, sleep: guarded.sleep });
    expect(stopped.ok).toBe(false);
    expect(guarded.deletes()).toHaveLength(1);
    expect(stopped.messages.join('\n')).toContain('label was removed');
  });

  it.each(['labeled', 'edited', 'opened', 'unlabeled'])(
    'does not call DELETE on %s',
    async (action) => {
      const fake = api({ files: [ci] });
      const result = await runGuard({
        env: env({ PR_ACTION: action }),
        fetch: fake.fetch,
        sleep: fake.sleep,
      });
      expect(result.ok).toBe(true);
      expect(fake.deletes()).toHaveLength(0);
      expect(fake.calls[0]).toEqual({ method: 'GET', url: labelsUrl });
    },
  );

  it.each(['', 'True', '1', 'false'])(
    'reads PR_BASE_CHANGED=%j as no base change',
    async (value) => {
      const fake = api({ files: [ci] });
      const result = await runGuard({
        env: env({ PR_ACTION: 'edited', PR_BASE_CHANGED: value }),
        fetch: fake.fetch,
        sleep: fake.sleep,
      });
      expect(result.ok).toBe(true);
      expect(fake.deletes()).toHaveLength(0);
    },
  );

  it.each(['GITHUB_TOKEN', 'GITHUB_REPOSITORY', 'PR_NUMBER', 'PR_ACTION', 'PR_CHANGED_FILES'])(
    'fails when %s is not set at all',
    async (name) => {
      const fake = api();
      const values = Object.fromEntries(Object.entries(env()).filter(([key]) => key !== name));
      const result = await runGuard({ env: values, fetch: fake.fetch, sleep: fake.sleep });
      expect(result).toEqual({
        ok: false,
        messages: [`The environment variable ${name} is missing`],
      });
    },
  );

  it('fails when PR_CHANGED_FILES is not a whole number', async () => {
    const fake = api();
    const result = await runGuard({
      env: env({ PR_ACTION: 'labeled', PR_CHANGED_FILES: 'x' }),
      fetch: fake.fetch,
      sleep: fake.sleep,
    });
    expect(result).toEqual({ ok: false, messages: ['PR_CHANGED_FILES must be a whole number'] });
    expect(fake.firstGet()).toBe(-1);
  });

  it('reports the message of an error, and a thrown value that is not an Error', async () => {
    const broken = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new Error('network down'));
    const labeled = env({ PR_ACTION: 'labeled' });
    expect(await runGuard({ env: labeled, fetch: broken })).toEqual({
      ok: false,
      messages: ['network down'],
    });
    const odd = vi.fn<typeof globalThis.fetch>().mockRejectedValue('offline');
    expect(await runGuard({ env: labeled, fetch: odd })).toEqual({
      ok: false,
      messages: ['offline'],
    });
  });

  it('sends the token and the API version on every call', async () => {
    const fake = api({ remove: [500, 204] });
    await runGuard({ env: env(), fetch: fake.fetch, sleep: fake.sleep });
    expect(fake.fetch.mock.calls.length).toBeGreaterThan(2);
    for (const [, init] of fake.fetch.mock.calls) expect(init?.headers).toEqual(HEADERS);
  });

  it('says why the DELETE failed: the last status, or the error it threw', async () => {
    const status = api({ remove: [500] });
    status.fetch.mockImplementation((_, init) =>
      Promise.resolve(
        new Response('{}', {
          status: init?.method === 'DELETE' ? 503 : 200,
          statusText: 'Slow Down',
        }),
      ),
    );
    const byStatus = await runGuard({ env: env(), fetch: status.fetch, sleep: status.sleep });
    expect(byStatus.messages).toEqual([
      `Could not remove the ${HUMAN_CHECKED_LABEL} label after 3 attempts (503 Slow Down)`,
    ]);

    const thrown = api({ remove: ['throw'] });
    const byError = await runGuard({ env: env(), fetch: thrown.fetch, sleep: thrown.sleep });
    expect(byError.messages).toEqual([
      `Could not remove the ${HUMAN_CHECKED_LABEL} label after 3 attempts (Error: network down)`,
    ]);
  });

  it('waits 2 seconds between the DELETE attempts by default', async () => {
    vi.useFakeTimers();
    try {
      const fake = api({ remove: [500, 204] });
      const result = runGuard({ env: env(), fetch: fake.fetch });
      await vi.advanceTimersByTimeAsync(1999);
      expect(fake.deletes()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect((await result).ok).toBe(true);
      expect(fake.deletes()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails without a token, before calling the API', async () => {
    const fake = api();
    const result = await runGuard({
      env: env({ GITHUB_TOKEN: '' }),
      fetch: fake.fetch,
      sleep: fake.sleep,
    });
    expect(result.ok).toBe(false);
    expect(result.messages.join('\n')).toContain('GITHUB_TOKEN');
    expect(fake.calls).toHaveLength(0);
  });

  it('reads the labels from the API, first, and ignores the event copy', async () => {
    const fake = api({ labels: [HUMAN_CHECKED_LABEL], files: [ci] });
    const result = await runGuard({
      env: env({ PR_ACTION: 'labeled', PR_LABELS: '[]' }),
      fetch: fake.fetch,
      sleep: fake.sleep,
    });
    expect(result.ok).toBe(true);
    expect(fake.calls[0]).toEqual({ method: 'GET', url: labelsUrl });
  });

  it('stops when the event has the label but the API does not', async () => {
    const fake = api({ labels: ['bug'], files: [ci] });
    const result = await runGuard({
      env: env({ PR_ACTION: 'edited', PR_LABELS: JSON.stringify([HUMAN_CHECKED_LABEL]) }),
      fetch: fake.fetch,
      sleep: fake.sleep,
    });
    expect(result.ok).toBe(false);
    expect(fake.deletes()).toHaveLength(0);
  });

  it('fails without reading the files when the labels cannot be read', async () => {
    const fake = api({ labels: 500, files: [app] });
    const result = await runGuard({
      env: env({ PR_ACTION: 'labeled' }),
      fetch: fake.fetch,
      sleep: fake.sleep,
    });
    expect(result.ok).toBe(false);
    expect(result.messages.join('\n')).toContain('500');
    expect(fake.calls).toEqual([{ method: 'GET', url: labelsUrl }]);
  });
  describe('the link to an issue', () => {
    const noLink = { PR_BODY: 'Forgot the issue' };

    it('fails a PR without Closes #<number> even when no guard file changed', async () => {
      const fake = api({ files: [app] });
      const result = await runGuard({
        env: env({ PR_ACTION: 'opened', ...noLink }),
        fetch: fake.fetch,
        sleep: fake.sleep,
      });
      expect(result.ok).toBe(false);
      expect(result.messages).toHaveLength(1);
      expect(result.messages[0]).toContain('Closes #<issue number>');
      expect(result.messages[0]).toContain('starts from an issue');
    });

    it('fails a PR without a body', async () => {
      const fake = api({ files: [app] });
      const environment = env({ PR_ACTION: 'opened' });
      delete environment['PR_BODY'];
      const result = await runGuard({ env: environment, fetch: fake.fetch, sleep: fake.sleep });
      expect(result.ok).toBe(false);
      expect(result.messages.join('\n')).toContain('Closes #<issue number>');
    });

    it('shows both reasons when the guard files and the link both fail', async () => {
      const fake = api({ labels: ['bug'], files: [ci] });
      const result = await runGuard({
        env: env({ PR_ACTION: 'opened', ...noLink }),
        fetch: fake.fetch,
        sleep: fake.sleep,
      });
      expect(result.ok).toBe(false);
      expect(result.messages).toHaveLength(2);
      expect(result.messages[0]).toContain('This PR changes guard files');
      expect(result.messages[1]).toContain('Closes #<issue number>');
    });

    it('shows only the failing reason when the link is there', async () => {
      const fake = api({ labels: ['bug'], files: [ci] });
      const result = await runGuard({
        env: env({ PR_ACTION: 'opened' }),
        fetch: fake.fetch,
        sleep: fake.sleep,
      });
      expect(result.ok).toBe(false);
      expect(result.messages).toHaveLength(1);
      expect(result.messages[0]).toContain('This PR changes guard files');
    });

    it('passes with both messages when both pass', async () => {
      const fake = api({ files: [app] });
      const result = await runGuard({
        env: env({ PR_ACTION: 'opened' }),
        fetch: fake.fetch,
        sleep: fake.sleep,
      });
      expect(result).toEqual({
        ok: true,
        messages: ['No guard file changed', 'The PR links an issue'],
      });
    });

    it('still sends the DELETE first, and shows both reasons when it cannot remove the label', async () => {
      const fake = api({ remove: [500] });
      const result = await runGuard({ env: env(noLink), fetch: fake.fetch, sleep: fake.sleep });
      expect(result.ok).toBe(false);
      expect(fake.methods()).toEqual(['DELETE', 'DELETE', 'DELETE']);
      expect(result.messages).toHaveLength(2);
      expect(result.messages[0]).toContain('Could not remove');
      expect(result.messages[1]).toContain('Closes #<issue number>');
    });

    it('removes the label and reads the labels and files as before when the link is missing', async () => {
      const fake = api({ files: [ci] });
      const result = await runGuard({ env: env(noLink), fetch: fake.fetch, sleep: fake.sleep });
      expect(fake.methods()).toEqual(['DELETE', 'GET', 'GET']);
      expect(fake.calls[0]).toEqual({ method: 'DELETE', url: deleteUrl });
      expect(result.messages).toHaveLength(2);
      expect(result.messages[0]).toContain('label was removed');
    });

    it('shows the link failure next to a broken run', async () => {
      const fake = api({ labels: 500 });
      const result = await runGuard({
        env: env({ PR_ACTION: 'labeled', ...noLink }),
        fetch: fake.fetch,
        sleep: fake.sleep,
      });
      expect(result.ok).toBe(false);
      expect(result.messages).toHaveLength(2);
      expect(result.messages[0]).toContain('500');
      expect(result.messages[1]).toContain('Closes #<issue number>');
    });
  });
});

describe('decideLinkedIssue', () => {
  // The words GitHub reads as closing an issue: (close[sd]?|fix(e[sd])?|resolve[sd]?) +#[0-9]+, any case.
  it.each([
    'Closes #42',
    'close #1',
    'closed #12',
    'Fix #3',
    'fixes #4',
    'FIXED #5',
    'resolve #6',
    'Resolves #7',
    'resolved #8',
    'Closes   #9',
    'Body\n\n- Closes #10\n',
    'Refs #1, closes #2',
    'enclosed #3',
  ])('accepts %j', (body) => {
    expect(decideLinkedIssue(body)).toEqual({
      ok: true,
      message: 'The PR links an issue',
    });
  });

  it.each([
    '',
    'Closes 42',
    'Closes#42',
    'Closes #',
    'Closes #abc',
    'Refs #42',
    'closing #42',
    'fixs #42',
    'resolv #42',
    'Closes\t#42',
    'Closes\n#42',
    'Closes \n#42',
  ])('rejects %j', (body) => {
    const decision = decideLinkedIssue(body);
    expect(decision.ok).toBe(false);
    expect(decision.message).toBe(
      "Write 'Closes #<issue number>' in the PR body. Every change starts from an issue",
    );
  });

  it.each([null, undefined])('rejects a missing body (%s)', (body) => {
    expect(decideLinkedIssue(body).ok).toBe(false);
  });
});

describe('listLabels', () => {
  it('follows the pages of labels', async () => {
    const pages = [
      Array.from({ length: 100 }, (_, i) => ({ name: `l${String(i)}` })),
      [{ name: HUMAN_CHECKED_LABEL }],
    ];
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(new Response(JSON.stringify(pages.shift()), { status: 200 })),
    );
    const labels = await listLabels({ token: 't', repository: 'o/r', number: 7, fetch });
    expect(labels).toHaveLength(101);
    expect(labels[100]).toBe(HUMAN_CHECKED_LABEL);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://api.github.com/repos/o/r/issues/7/labels?per_page=100&page=1',
      'https://api.github.com/repos/o/r/issues/7/labels?per_page=100&page=2',
    ]);
  });

  it.each([
    [
      '{}',
      'GET https://api.github.com/repos/o/r/issues/7/labels?per_page=100&page=1 did not return a list',
    ],
    ['[{"id":1}]', '/repos/o/r/issues/7/labels returned a label without a name'],
    ['[null]', '/repos/o/r/issues/7/labels returned a label without a name'],
  ])('says what is wrong with the answer %s', async (body, message) => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(new Response(body, { status: 200 })),
    );
    await expect(listLabels({ token: 't', repository: 'o/r', number: 7, fetch })).rejects.toThrow(
      new Error(message),
    );
  });

  it.each([['{}'], ['[{"id":1}]'], ['[null]']])('throws on a malformed answer %s', async (body) => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(new Response(body, { status: 200 })),
    );
    await expect(listLabels({ token: 't', repository: 'o/r', number: 7, fetch })).rejects.toThrow();
  });
});

describe('extractReviewedShas and decideReviewedSha', () => {
  const head = '0123456789abcdef0123456789abcdef01234567';
  const line = (sha: string) =>
    `- [x] The adversarial review passed. Reviewed commit: \`${sha}\` (must be the PR's HEAD). Findings and fixes:`;

  it('does not take the template placeholder for a SHA', () => {
    const body = line('<SHA>');
    expect(extractReviewedShas(body)).toEqual([]);
    const decision = decideReviewedSha({ body, headSha: head });
    expect(decision.ok).toBe(false);
    expect(decision.message).toContain('Reviewed commit');
  });

  it('passes a short SHA that starts the HEAD', () => {
    const body = `## Checks\n\n${line('0123456')}\n`;
    expect(extractReviewedShas(body)).toEqual(['0123456']);
    expect(decideReviewedSha({ body, headSha: head }).ok).toBe(true);
  });

  it('passes the full SHA', () => {
    expect(decideReviewedSha({ body: line(head), headSha: head }).ok).toBe(true);
  });

  it('ignores case', () => {
    expect(decideReviewedSha({ body: line('0123456789ABCDEF'), headSha: head }).ok).toBe(true);
    expect(
      decideReviewedSha({ body: line('0123456789abcdef'), headSha: head.toUpperCase() }).ok,
    ).toBe(true);
  });

  it('stops a different SHA', () => {
    const decision = decideReviewedSha({ body: line('fedcba9'), headSha: head });
    expect(decision.ok).toBe(false);
    expect(decision.message).toContain('fedcba9');
    expect(decision.message).toContain(head);
  });

  it('stops an empty or missing body', () => {
    expect(decideReviewedSha({ body: '', headSha: head }).ok).toBe(false);
    expect(decideReviewedSha({ body: null, headSha: head }).ok).toBe(false);
    expect(decideReviewedSha({ body: undefined, headSha: head }).ok).toBe(false);
  });

  it('passes with a message naming the HEAD', () => {
    expect(decideReviewedSha({ body: line('0123456'), headSha: head })).toEqual({
      ok: true,
      message: `The reviewed commit is the PR's HEAD (${head})`,
    });
  });

  it('names every SHA that differs', () => {
    const body = `${line('fedcba9')}\nReviewed commit: abcdef0`;
    expect(decideReviewedSha({ body, headSha: head }).message).toContain('fedcba9, abcdef0');
  });

  it('stops when one of two SHAs differs', () => {
    const body = `${line('0123456')}\nReviewed commit: fedcba9`;
    expect(extractReviewedShas(body)).toEqual(['0123456', 'fedcba9']);
    expect(decideReviewedSha({ body, headSha: head }).ok).toBe(false);
  });

  it('only reads lines about the reviewed commit', () => {
    const body = `The latest commit of the base branch is fedcba9\n${line('0123456')}`;
    expect(extractReviewedShas(body)).toEqual(['0123456']);
  });

  it('skips hex runs shorter than 7 or longer than 40, or inside a word', () => {
    const body = `Reviewed commit: abc123 ${head}0 x0123456 0123456x ${line('0123456')}`;
    expect(extractReviewedShas(body)).toEqual(['0123456']);
  });

  // Only the first SHA after the words counts, so an earlier round's SHA on the same line is not read.
  it('reads only the first SHA after the words on a line', () => {
    const body = "Reviewed commit: `0123456` (must be the PR's HEAD). Round 1 (deadbee, passed)";
    expect(extractReviewedShas(body)).toEqual(['0123456']);
    expect(decideReviewedSha({ body, headSha: head }).ok).toBe(true);
  });

  it('does not read hex before the words', () => {
    const body = '2026abcd round 1 deadbee, then Reviewed commit: `<SHA>`';
    expect(extractReviewedShas(body)).toEqual([]);
    expect(decideReviewedSha({ body, headSha: head }).ok).toBe(false);
    const two = `${body}\n${line('0123456')}`;
    expect(extractReviewedShas(two)).toEqual(['0123456']);
    expect(decideReviewedSha({ body: two, headSha: head }).ok).toBe(true);
  });

  it('reads after the first mention of the words', () => {
    const body = 'Reviewed commit: 0123456, previous Reviewed commit: fedcba9';
    expect(extractReviewedShas(body)).toEqual(['0123456']);
  });

  it('reads CRLF bodies', () => {
    expect(extractReviewedShas(`before\r\n${line('0123456')}\r\nafter`)).toEqual(['0123456']);
  });
});

// Read the real PR template rather than a copy, so a change to the template that breaks
// the reviewed-SHA check (an extra line naming a reviewed commit, a renamed placeholder) fails here.
describe('extractReviewedShas and decideReviewedSha on the real PR template', () => {
  const head = '0123456789abcdef0123456789abcdef01234567';
  const template = readFileSync(join(ROOT, '.github/pull_request_template.md'), 'utf8');

  it('has exactly one <SHA> placeholder', () => {
    expect(template.split('<SHA>')).toHaveLength(2);
  });

  it('does not pass the template as it is', () => {
    expect(extractReviewedShas(template)).toEqual([]);
    expect(decideReviewedSha({ body: template, headSha: head }).ok).toBe(false);
  });

  it('passes the template with the placeholder filled with the HEAD', () => {
    const short = head.slice(0, 7);
    const body = template.replace('<SHA>', short);
    expect(extractReviewedShas(body)).toEqual([short]);
    expect(decideReviewedSha({ body, headSha: head }).ok).toBe(true);
  });
});

describe('listPullFiles', () => {
  const page = (count: number, from: number): PullFile[] =>
    Array.from({ length: count }, (_, i) => modified(`f${String(from + i)}.ts`));

  const respond = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, statusText: status === 200 ? 'OK' : 'Not Found' });

  it('follows the pages until one has fewer than 100 files', async () => {
    const pages = [page(100, 0), page(100, 100), page(3, 200)];
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(respond(pages.shift())));
    const files = await listPullFiles({ token: 't0k', repository: 'o/r', number: 7, fetch });
    expect(files).toHaveLength(203);
    expect(files[202]?.filename).toBe('f202.ts');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(
      [1, 2, 3].map(
        (n) => `https://api.github.com/repos/o/r/pulls/7/files?per_page=100&page=${String(n)}`,
      ),
    );
    expect(fetch.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer t0k' });
  });

  it('asks for a second page when the first is exactly full', async () => {
    const pages = [page(100, 0), []];
    const fetch = vi.fn(() => Promise.resolve(respond(pages.shift())));
    await expect(
      listPullFiles({ token: 't', repository: 'o/r', number: 1, fetch }),
    ).resolves.toHaveLength(100);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('sends the token and the API version', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(respond([])));
    await listPullFiles({ token: 't0k', repository: 'o/r', number: 7, fetch });
    expect(fetch.mock.calls[0]?.[1]?.headers).toEqual(HEADERS);
  });

  it('throws when the answer is not a list', async () => {
    const fetch = vi.fn(() => Promise.resolve(respond({ message: 'x' })));
    await expect(
      listPullFiles({ token: 't', repository: 'o/r', number: 1, fetch }),
    ).rejects.toThrow(
      new Error(
        'GET https://api.github.com/repos/o/r/pulls/1/files?per_page=100&page=1 did not return a list',
      ),
    );
  });

  it('throws on an HTTP error', async () => {
    const fetch = vi.fn(() => Promise.resolve(respond({ message: 'Not Found' }, 404)));
    await expect(
      listPullFiles({ token: 't', repository: 'o/r', number: 1, fetch }),
    ).rejects.toThrow('404');
  });
});

describe('checkFileCount', () => {
  it('passes when every changed file was read', () => {
    expect(checkFileCount([app, ci], 2).ok).toBe(true);
    expect(checkFileCount([], 0).ok).toBe(true);
    expect(checkFileCount([app, ci], 2).message).toBe('Read 2 changed files');
  });

  it('stops when the API returned fewer files than the PR has', () => {
    const decision = checkFileCount([app], 3001);
    expect(decision.ok).toBe(false);
    expect(decision.message).toContain('3001');
  });

  it('stops when the counts differ the other way', () => {
    expect(checkFileCount([app, ci], 1).ok).toBe(false);
  });
});

// The CLI that the workflow runs. Importing the module above did not run it.
describe('node scripts/guard-check.mjs', () => {
  const script = join(ROOT, 'scripts', 'guard-check.mjs');
  const head = '0123456789abcdef0123456789abcdef01234567';
  const run = (args: string[], env: Record<string, string>) =>
    spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      env: { NODE_ENV: 'test', ...env },
    });

  it('passes reviewed-sha when the body names the HEAD', () => {
    const result = run(['reviewed-sha'], {
      PR_BODY: 'Reviewed commit: `0123456`',
      PR_HEAD_SHA: head,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain('::error::');
  });

  it('fails reviewed-sha with an error annotation', () => {
    const result = run(['reviewed-sha'], { PR_BODY: '', PR_HEAD_SHA: head });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('::error::');
  });

  it('fails without the values it needs', () => {
    const result = run(['guard'], {});
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('::error::');
    expect(result.stdout).toContain('GITHUB_TOKEN');
  });

  it('fails on an unknown command', () => {
    expect(run(['nope'], {}).status).toBe(1);
  });
});

// The same CLI, run in this process so that mutation testing sees it.
describe('guard-check.mjs in process', () => {
  const script = join(ROOT, 'scripts', 'guard-check.mjs');
  const head = '0123456789abcdef0123456789abcdef01234567';
  const guardEnv = {
    GITHUB_TOKEN: 't0k',
    GITHUB_REPOSITORY: 'o/r',
    PR_NUMBER: '7',
    PR_ACTION: 'labeled',
    PR_CHANGED_FILES: '1',
    PR_BODY: 'Closes #42',
  };
  const linkError =
    "::error::Write 'Closes #<issue number>' in the PR body. Every change starts from an issue\n";
  // Answers the labels GET with no label and the files GET with `files`.
  const github = (files: PullFile[]) =>
    vi.fn<typeof globalThis.fetch>((input) => {
      const url = input instanceof Request ? input.url : String(input);
      const body = url.includes('/labels?') ? [] : files;
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    });

  it('passes reviewed-sha when the body names the HEAD', async () => {
    const result = await runScript(script, {
      args: ['reviewed-sha'],
      env: { PR_BODY: 'Reviewed commit: `0123456`', PR_HEAD_SHA: head },
    });
    expect(result).toEqual({
      exitCode: undefined,
      stdout: `The reviewed commit is the PR's HEAD (${head})\n`,
      stderr: '',
    });
  });

  it('fails reviewed-sha with an error annotation', async () => {
    const result = await runScript(script, {
      args: ['reviewed-sha'],
      env: { PR_BODY: 'Reviewed commit: fedcba9', PR_HEAD_SHA: head },
    });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe(
      `::error::The reviewed commit (fedcba9) is not the PR's HEAD (${head}). Review the HEAD commit and fix the SHA in the body\n`,
    );
  });

  it('fails reviewed-sha without the HEAD', async () => {
    const result = await runScript(script, { args: ['reviewed-sha'], env: { PR_BODY: '' } });
    expect(result).toEqual({
      exitCode: 1,
      stdout: '::error::The environment variable PR_HEAD_SHA is missing\n',
      stderr: '',
    });
  });

  it('passes guard with the files the API returns', async () => {
    const fetch = github([app]);
    const result = await runScript(script, { args: ['guard'], env: guardEnv, fetch });
    expect(result).toEqual({
      exitCode: undefined,
      stdout: 'No guard file changed\nThe PR links an issue\n',
      stderr: '',
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('fails guard on a missing link alone, printing only that reason', async () => {
    const result = await runScript(script, {
      args: ['guard'],
      env: { ...guardEnv, PR_BODY: 'Forgot the issue' },
      fetch: github([app]),
    });
    expect(result).toEqual({ exitCode: 1, stdout: linkError, stderr: '' });
  });

  it('fails guard on both reasons, printing each as an error annotation', async () => {
    const result = await runScript(script, {
      args: ['guard'],
      env: { ...guardEnv, PR_BODY: '' },
      fetch: github([ci]),
    });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toMatch(/^::error::This PR changes guard files\. [^\n]*\n/);
    expect(result.stdout.endsWith(linkError)).toBe(true);
    expect(result.stdout.split('\n')).toHaveLength(3);
  });

  it('fails guard with an error annotation', async () => {
    const result = await runScript(script, {
      args: ['guard'],
      env: guardEnv,
      fetch: github([ci]),
    });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toMatch(/^::error::This PR changes guard files\. [^\n]*\n$/);
  });

  // The link to an issue needs no API, so it is judged and reported even when the API values are missing.
  it('fails guard without the values it needs, and still reports the missing link', async () => {
    const result = await runScript(script, { args: ['guard'] });
    expect(result).toEqual({
      exitCode: 1,
      stdout: `::error::The environment variable GITHUB_TOKEN is missing\n${linkError}`,
      stderr: '',
    });
  });

  it.each([[['nope']], [[]]])('fails on an unknown command %j', async (args) => {
    const result = await runScript(script, { args, env: guardEnv, fetch: github([app]) });
    expect(result).toEqual({
      exitCode: 1,
      stdout: `::error::Usage: node scripts/guard-check.mjs guard|reviewed-sha (${String(args[0])})\n`,
      stderr: '',
    });
  });

  it('does nothing when imported from another file, or with no file', async () => {
    const fetch = github([ci]);
    const quiet = { exitCode: undefined, stdout: '', stderr: '' };
    const other = join(ROOT, 'scripts', 'other.mjs');
    for (const entry of [other, null]) {
      expect(await runScript(script, { args: ['guard'], env: guardEnv, fetch, entry })).toEqual(
        quiet,
      );
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

// The workflow runs on pull_request_target, with secrets and write access, so it must not run the PR's code.
describe('guard-files.yml', () => {
  const workflow = readFileSync(join(ROOT, '.github/workflows/guard-files.yml'), 'utf8');

  it('runs on pull_request_target for the events that change the PR or its labels', () => {
    expect(workflow).toMatch(/^on:\n {2}pull_request_target:\n/m);
    expect(workflow).not.toMatch(/^ {2}pull_request:/m);
    expect(workflow).toContain(
      'types: [opened, reopened, synchronize, edited, labeled, unlabeled]',
    );
  });

  it('gives no permissions at the top level', () => {
    expect(workflow).toMatch(/^permissions: \{\}$/m);
  });

  it('checks out only the default branch, without credentials', () => {
    const checkouts = workflow.match(/uses: actions\/checkout@/g) ?? [];
    expect(checkouts.length).toBeGreaterThan(0);
    const refs = workflow.match(/^ +ref: .*$/gm) ?? [];
    expect(refs).toHaveLength(checkouts.length);
    for (const ref of refs) {
      expect(ref.trim()).toBe('ref: ${{ github.event.repository.default_branch }}');
    }
    expect(workflow.match(/^ +persist-credentials: false$/gm)).toHaveLength(checkouts.length);
    expect(workflow).not.toContain('github.event.pull_request.head.ref');
    expect(workflow).not.toContain('github.head_ref');
  });

  it('passes values through env, not into run', () => {
    const runs = workflow.match(/^ +run: .*$/gm) ?? [];
    expect(runs.length).toBeGreaterThan(0);
    expect(workflow).not.toMatch(/^ +run: *[|>]/m);
    for (const run of runs) {
      expect(run).not.toContain('${{');
    }
  });

  it('hands the PR body to the guard job, which checks the link to an issue', () => {
    const guard = workflow.slice(
      workflow.indexOf('\n  guard:\n'),
      workflow.indexOf('\n  reviewed-sha:\n'),
    );
    expect(guard).toMatch(/^ {10}PR_BODY: \$\{\{ github\.event\.pull_request\.body \}\}$/m);
    expect(guard).toContain('run: node scripts/guard-check.mjs guard');
    expect(guard).toMatch(/^ {4}name: .*issue/m);
  });

  it('does not hand the event labels to the script', () => {
    expect(workflow).not.toContain('PR_LABELS');
    expect(workflow).not.toContain('pull_request.labels');
  });

  it('tells the script whether the base branch changed, as a boolean in env', () => {
    expect(workflow).toMatch(
      /^ {10}PR_BASE_CHANGED: \$\{\{ github\.event\.changes\.base != null \}\}$/m,
    );
    expect(workflow.match(/github\.event\.changes/g)).toHaveLength(1);
  });

  it('pins every action to a full commit SHA', () => {
    const uses = workflow.match(/^ +(?:- )?uses: .*$/gm) ?? [];
    expect(uses.length).toBeGreaterThan(0);
    for (const use of uses) {
      expect(use).toMatch(/uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40}(?: #.*)?$/);
    }
  });
});
