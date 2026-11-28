import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import {
  checkCommitCount,
  decideCommitEmails,
  isAnonymousEmail,
  listPullCommits,
  runCommitEmails,
} from '../commit-emails.mjs';
import { runScript } from './run-script';

// The CI check that stops commits whose author or committer email is not an anonymous address.
const ROOT = join(import.meta.dirname, '..', '..');

type Commit = {
  sha: string;
  commit: {
    author: { name: string; email: string } | null;
    committer: { name: string; email: string } | null;
  };
};

const ANON = '123+someone@users.noreply.github.com';
const PRIVATE = 'jane.doe@example.com';

let counter = 0;
function commit(author: string = ANON, committer: string = ANON): Commit {
  counter++;
  const sha = `${counter.toString(16).padStart(7, '0')}${'a'.repeat(33)}`;
  return {
    sha,
    commit: { author: { name: 'x', email: author }, committer: { name: 'x', email: committer } },
  };
}

describe('isAnonymousEmail', () => {
  it.each([
    'someone@users.noreply.github.com',
    '123+someone@users.noreply.github.com',
    '49699333+dependabot[bot]@users.noreply.github.com',
    '41898282+github-actions[bot]@users.noreply.github.com',
    'Someone@Users.NoReply.GitHub.com',
    'noreply@anthropic.com',
    'NoReply@Anthropic.com',
    'noreply@github.com',
    'NOREPLY@GITHUB.COM',
  ])('allows %s', (email) => {
    expect(isAnonymousEmail(email)).toBe(true);
  });

  it.each([
    PRIVATE,
    'noreply@anthropic.com.evil.com',
    'x@users.noreply.github.com.evil',
    'x@xusers.noreply.github.com',
    'x@evil.users.noreply.github.com',
    'x@users.noreply.github.comx',
    'x@usersxnoreply.github.com',
    'xnoreply@anthropic.com',
    'noreply@sub.anthropic.com',
    'noreply@anthropicxcom',
    'xnoreply@github.com',
    'noreply@github.com.evil',
    'noreply@githubxcom',
    'noreply@sub.github.com',
    'someone@github.com',
    '@users.noreply.github.com',
    'a@b@users.noreply.github.com',
    'a b@users.noreply.github.com',
    ' noreply@github.com',
    'noreply@github.com ',
    'noreply@github.com\n',
    'x@users.noreply.github.com\nnoreply@github.com',
    'me@MacBook-Pro.local',
    '',
  ])('does not allow %j', (email) => {
    expect(isAnonymousEmail(email)).toBe(false);
  });

  it.each([undefined, null, 1, {}])('does not allow a value that is not a string (%j)', (email) => {
    expect(isAnonymousEmail(email)).toBe(false);
  });

  it('does not allow a value that only reads as an allowed address', () => {
    expect(isAnonymousEmail(['noreply@github.com'])).toBe(false);
  });
});

describe('decideCommitEmails', () => {
  it('passes when every author and committer is anonymous', () => {
    const decision = decideCommitEmails([
      commit(),
      commit('noreply@anthropic.com', 'noreply@github.com'),
    ]);
    expect(decision.ok).toBe(true);
    expect(decision.messages).toHaveLength(1);
    expect(decision.messages[0]).toContain('2');
  });

  it('passes an empty list', () => {
    expect(decideCommitEmails([]).ok).toBe(true);
  });

  it('names the short SHA and the author', () => {
    const bad = commit(PRIVATE, ANON);
    const decision = decideCommitEmails([commit(), bad]);
    expect(decision.ok).toBe(false);
    const text = decision.messages.join('\n');
    expect(text).toContain(bad.sha.slice(0, 7));
    expect(text).not.toContain(bad.sha.slice(0, 8));
    expect(text).toContain('the author email');
    expect(text).not.toContain('the committer email');
  });

  it('names the short SHA and the committer', () => {
    const bad = commit(ANON, PRIVATE);
    const decision = decideCommitEmails([bad]);
    expect(decision.ok).toBe(false);
    const text = decision.messages.join('\n');
    expect(text).toContain(bad.sha.slice(0, 7));
    expect(text).toContain('the committer email');
    expect(text).not.toContain('the author email');
  });

  it('lists every commit and both addresses that fail', () => {
    const first = commit(PRIVATE, PRIVATE);
    const second = commit(ANON, 'me@MacBook-Pro.local');
    const decision = decideCommitEmails([first, commit(), second]);
    expect(decision.ok).toBe(false);
    const hits = decision.messages.filter((m) => /^Commit [0-9a-f]{7}: /.test(m));
    expect(hits).toEqual([
      `Commit ${first.sha.slice(0, 7)}: the author email is not an anonymous address`,
      `Commit ${first.sha.slice(0, 7)}: the committer email is not an anonymous address`,
      `Commit ${second.sha.slice(0, 7)}: the committer email is not an anonymous address`,
    ]);
  });

  it('says how to fix it, once', () => {
    const decision = decideCommitEmails([commit(PRIVATE), commit(PRIVATE)]);
    const text = decision.messages.join('\n');
    expect(text.match(/git config user\.email/g)).toHaveLength(1);
    expect(text).toContain('users.noreply.github.com');
    expect(text).toContain('git commit --amend --reset-author');
    expect(text).toContain('git log');
  });

  it('never prints the address, its local part or its domain', () => {
    const decision = decideCommitEmails([
      commit(PRIVATE, 'alex@MacBook-Pro.local'),
      commit('no-at-sign', ANON),
    ]);
    const text = decision.messages.join('\n');
    for (const leak of ['jane', 'doe', 'example.com', 'alex', 'MacBook', 'no-at-sign']) {
      expect(text).not.toContain(leak);
    }
  });

  it('prints only hex from the SHA', () => {
    const odd = { ...commit(PRIVATE), sha: '<b>evil</b>1234567' };
    const text = decideCommitEmails([odd]).messages.join('\n');
    expect(text).not.toContain('evil');
    expect(text).not.toContain('<b>');
    expect(decideCommitEmails([odd]).ok).toBe(false);
  });

  it.each([
    ['a number', 1234567],
    ['missing', undefined],
    ['not hex at the start', 'zz0123456789abcdef'],
    ['shorter than 7', 'abc123'],
  ])('says the SHA is unknown when it is %s', (_, sha) => {
    const decision = decideCommitEmails([{ ...commit(PRIVATE), sha }]);
    expect(decision.messages[0]).toBe(
      'Commit (unknown SHA): the author email is not an anonymous address',
    );
  });

  it.each([
    ['author is null', { sha: 'abcdef1234', commit: { author: null, committer: { email: ANON } } }],
    [
      'committer is null',
      { sha: 'abcdef1234', commit: { author: { email: ANON }, committer: null } },
    ],
    ['email is missing', { sha: 'abcdef1234', commit: { author: {}, committer: { email: ANON } } }],
    [
      'email is a number',
      { sha: 'abcdef1234', commit: { author: { email: 1 }, committer: { email: ANON } } },
    ],
    ['commit is missing', { sha: 'abcdef1234' }],
    ['the item is null', null],
  ])('fails when the %s', (_, item) => {
    const decision = decideCommitEmails([item]);
    expect(decision.ok).toBe(false);
  });
});

describe('checkCommitCount', () => {
  it('passes when the counts match', () => {
    const decision = checkCommitCount([commit(), commit()], 2);
    expect(decision.ok).toBe(true);
    expect(decision.message).toContain('2');
  });

  it('stops when the API returned fewer commits than the PR has', () => {
    const decision = checkCommitCount([commit()], 251);
    expect(decision.ok).toBe(false);
    expect(decision.message).toContain('1');
    expect(decision.message).toContain('251');
  });

  it('stops when the counts differ the other way', () => {
    expect(checkCommitCount([commit(), commit()], 1).ok).toBe(false);
  });
});

describe('listPullCommits', () => {
  it('reads every page with the token', async () => {
    const pages = [Array.from({ length: 100 }, () => commit()), [commit()]];
    const urls: string[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
      urls.push(input instanceof Request ? input.url : String(input));
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer t0k');
      return Promise.resolve(new Response(JSON.stringify(pages.shift() ?? []), { status: 200 }));
    });
    const commits = await listPullCommits({ token: 't0k', repository: 'o/r', number: '7', fetch });
    expect(commits).toHaveLength(101);
    for (const [, init] of fetch.mock.calls) {
      expect(init?.headers).toEqual({
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer t0k',
        'X-GitHub-Api-Version': '2022-11-28',
      });
    }
    expect(urls).toEqual([
      'https://api.github.com/repos/o/r/pulls/7/commits?per_page=100&page=1',
      'https://api.github.com/repos/o/r/pulls/7/commits?per_page=100&page=2',
    ]);
  });
});

describe('runCommitEmails', () => {
  const env = (overrides: Record<string, string> = {}): Record<string, string> => ({
    GITHUB_TOKEN: 't0k',
    GITHUB_REPOSITORY: 'o/r',
    PR_NUMBER: '7',
    PR_COMMITS: '1',
    ...overrides,
  });

  // A fake GitHub API that answers the pages of the commits list in turn: a list, an HTTP status,
  // a value that is not a list, or 'throw' for a network error.
  function api(...pages: (unknown[] | number | 'not a list' | 'throw')[]) {
    const urls: string[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>((input) => {
      urls.push(input instanceof Request ? input.url : String(input));
      const page = pages.shift() ?? [];
      if (page === 'throw') return Promise.reject(new Error('network down'));
      if (typeof page === 'number') {
        return Promise.resolve(new Response('{}', { status: page, statusText: 'Server Error' }));
      }
      const body = page === 'not a list' ? { message: 'x' } : page;
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    });
    return { fetch, urls };
  }

  const many = (n: number) => Array.from({ length: n }, () => commit());

  it('passes a PR whose commits are all anonymous', async () => {
    const fake = api([commit()]);
    const result = await runCommitEmails({ env: env(), fetch: fake.fetch });
    expect(result.ok).toBe(true);
    expect(fake.urls).toEqual([
      'https://api.github.com/repos/o/r/pulls/7/commits?per_page=100&page=1',
    ]);
  });

  it('stops a PR with a private address, without printing it', async () => {
    const bad = commit(PRIVATE);
    const result = await runCommitEmails({ env: env(), fetch: api([bad]).fetch });
    expect(result.ok).toBe(false);
    const text = result.messages.join('\n');
    expect(text).toContain(bad.sha.slice(0, 7));
    expect(text).not.toContain('example.com');
    expect(text).not.toContain('jane');
  });

  it('reads the next page when a page is full, and stops at an empty one', async () => {
    const fake = api(many(100), []);
    const result = await runCommitEmails({ env: env({ PR_COMMITS: '100' }), fetch: fake.fetch });
    expect(result.ok).toBe(true);
    expect(fake.urls).toHaveLength(2);
    expect(fake.urls[1]).toBe(
      'https://api.github.com/repos/o/r/pulls/7/commits?per_page=100&page=2',
    );
  });

  it('reads all 250 commits on three pages', async () => {
    const last = commit(ANON, PRIVATE);
    const fake = api(many(100), many(100), [...many(49), last]);
    const result = await runCommitEmails({ env: env({ PR_COMMITS: '250' }), fetch: fake.fetch });
    expect(fake.urls).toHaveLength(3);
    expect(result.ok).toBe(false);
    expect(result.messages.join('\n')).toContain(last.sha.slice(0, 7));
  });

  it('stops when the API returned fewer commits than the PR has (over 250)', async () => {
    const fake = api(many(100), many(100), many(50));
    const result = await runCommitEmails({ env: env({ PR_COMMITS: '300' }), fetch: fake.fetch });
    expect(result.ok).toBe(false);
    expect(result.messages.join('\n')).toContain('300');
  });

  it('stops when the API returned more commits than the event said', async () => {
    const result = await runCommitEmails({
      env: env({ PR_COMMITS: '1' }),
      fetch: api([commit(), commit()]).fetch,
    });
    expect(result.ok).toBe(false);
  });

  it('stops on a count mismatch even when every commit it read is fine', async () => {
    const result = await runCommitEmails({
      env: env({ PR_COMMITS: '3' }),
      fetch: api([commit(), commit()]).fetch,
    });
    expect(result.ok).toBe(false);
    expect(result.messages).toHaveLength(1);
  });

  it('stops when the API fails', async () => {
    const result = await runCommitEmails({ env: env(), fetch: api(500).fetch });
    expect(result.ok).toBe(false);
    expect(result.messages.join('\n')).toContain('500');
  });

  it('stops when a later page fails', async () => {
    const result = await runCommitEmails({
      env: env({ PR_COMMITS: '101' }),
      fetch: api(many(100), 502).fetch,
    });
    expect(result.ok).toBe(false);
    expect(result.messages.join('\n')).toContain('502');
  });

  it('passes a PR with no commits', async () => {
    const result = await runCommitEmails({ env: env({ PR_COMMITS: '0' }), fetch: api([]).fetch });
    expect(result.ok).toBe(true);
  });

  it('reports a thrown value that is not an Error', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue('offline');
    const result = await runCommitEmails({ env: env(), fetch });
    expect(result).toEqual({ ok: false, messages: ['offline'] });
  });

  it('stops when the network fails', async () => {
    const result = await runCommitEmails({ env: env(), fetch: api('throw').fetch });
    expect(result).toEqual({ ok: false, messages: ['network down'] });
  });

  it('stops when the API does not return a list', async () => {
    const result = await runCommitEmails({ env: env(), fetch: api('not a list').fetch });
    expect(result.ok).toBe(false);
    expect(result.messages.join('\n')).toContain('did not return a list');
  });

  it.each(['GITHUB_TOKEN', 'GITHUB_REPOSITORY', 'PR_NUMBER', 'PR_COMMITS'])(
    'stops without %s, before calling the API',
    async (name) => {
      const fake = api([commit()]);
      for (const value of [undefined, '']) {
        const values: Record<string, string | undefined> = { ...env(), [name]: value };
        const result = await runCommitEmails({ env: values, fetch: fake.fetch });
        expect(result.ok).toBe(false);
        expect(result.messages.join('\n')).toContain(name);
      }
      expect(fake.fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['1.5', 'abc', '-1'])('stops when PR_COMMITS is %s', async (value) => {
    const fake = api([commit()]);
    const result = await runCommitEmails({ env: env({ PR_COMMITS: value }), fetch: fake.fetch });
    expect(result.ok).toBe(false);
    expect(result.messages.join('\n')).toContain('PR_COMMITS');
    expect(fake.fetch).not.toHaveBeenCalled();
  });
});

// The CLI that the workflow runs. Importing the module above did not run it.
describe('node scripts/commit-emails.mjs', () => {
  const script = join(ROOT, 'scripts', 'commit-emails.mjs');

  it('fails without the values it needs', () => {
    const result = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: { NODE_ENV: 'test' },
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('::error::');
    expect(result.stdout).toContain('GITHUB_TOKEN');
  });
});

// The same CLI, run in this process so that mutation testing sees it.
describe('commit-emails.mjs in process', () => {
  const script = join(ROOT, 'scripts', 'commit-emails.mjs');
  const env = {
    GITHUB_TOKEN: 't0k',
    GITHUB_REPOSITORY: 'o/r',
    PR_NUMBER: '7',
    PR_COMMITS: '1',
  };
  const answer = (commits: unknown[]) =>
    vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(new Response(JSON.stringify(commits), { status: 200 })),
    );

  it('passes with the commits the API returns', async () => {
    const fetch = answer([commit()]);
    const result = await runScript(script, { env, fetch });
    expect(result).toEqual({
      exitCode: undefined,
      stdout: 'The author and committer emails of 1 commits are anonymous addresses\n',
      stderr: '',
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('fails with an error annotation for each message', async () => {
    const bad = commit(PRIVATE);
    const result = await runScript(script, { env, fetch: answer([bad]) });
    expect(result.exitCode).toBe(1);
    const lines = result.stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toMatch(/^::error::/);
    expect(lines[0]).toContain(bad.sha.slice(0, 7));
  });

  it('fails without the values it needs', async () => {
    const result = await runScript(script);
    expect(result).toEqual({
      exitCode: 1,
      stdout: '::error::The environment variable GITHUB_TOKEN is missing\n',
      stderr: '',
    });
  });

  it('does nothing when imported from another file, or with no file', async () => {
    const fetch = answer([commit()]);
    const quiet = { exitCode: undefined, stdout: '', stderr: '' };
    const other = join(ROOT, 'scripts', 'other.mjs');
    expect(await runScript(script, { env, fetch, entry: other })).toEqual(quiet);
    expect(await runScript(script, { env, fetch, entry: null })).toEqual(quiet);
    expect(fetch).not.toHaveBeenCalled();
  });
});

// The workflow runs on pull_request_target with a token, so it must not run the PR's code.
describe('commit-emails.yml', () => {
  const workflow = readFileSync(join(ROOT, '.github/workflows/commit-emails.yml'), 'utf8');

  // edited covers a new base branch, which changes the PR's commits. Every edited run checks again.
  it('runs on pull_request_target when the commits can change', () => {
    expect(workflow).toMatch(/^on:\n {2}pull_request_target:\n/m);
    expect(workflow).not.toMatch(/^ {2}pull_request:/m);
    expect(workflow).toMatch(/^ {4}types: \[opened, reopened, synchronize, edited\]$/m);
    expect(workflow).not.toMatch(/^ +if:/m);
  });

  it('gives no permissions at the top level', () => {
    expect(workflow).toMatch(/^permissions: \{\}$/m);
  });

  it('checks out only the script from the default branch, without credentials', () => {
    const checkouts = workflow.match(/uses: actions\/checkout@/g) ?? [];
    expect(checkouts).toHaveLength(1);
    expect(workflow.match(/^ +ref: .*$/gm)).toEqual([
      '          ref: ${{ github.event.repository.default_branch }}',
    ]);
    expect(workflow.match(/^ +persist-credentials: false$/gm)).toHaveLength(1);
    expect(workflow.match(/^ +sparse-checkout: .*$/gm)).toEqual([
      '          sparse-checkout: scripts/commit-emails.mjs',
    ]);
    expect(workflow).toMatch(/^ +sparse-checkout-cone-mode: false$/m);
    expect(workflow).not.toContain('github.event.pull_request.head.ref');
    expect(workflow).not.toContain('github.head_ref');
  });

  it('runs the script with node, passing values through env', () => {
    const runs = workflow.match(/^ +run: .*$/gm) ?? [];
    expect(runs.map((run) => run.trim())).toEqual(['run: node scripts/commit-emails.mjs']);
    expect(workflow).not.toMatch(/^ +run: *[|>]/m);
    expect(workflow).toMatch(
      /^ {10}PR_COMMITS: \$\{\{ github\.event\.pull_request\.commits \}\}$/m,
    );
    expect(workflow).toMatch(/^ {10}PR_NUMBER: \$\{\{ github\.event\.pull_request\.number \}\}$/m);
    expect(workflow).toMatch(/^ {10}GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}$/m);
  });
});
