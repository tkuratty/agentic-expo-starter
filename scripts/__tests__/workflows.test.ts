import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { GUARD_FILES } from '../guard-check.mjs';

// How the workflows in .github/workflows must be written. The checks read the YAML as text, line by
// line, so they only understand the block style the workflows use (no flow maps for jobs, no anchors).
const ROOT = join(import.meta.dirname, '..', '..');
const DIR = join(ROOT, '.github', 'workflows');

const workflows = readdirSync(DIR)
  .filter((name) => /\.ya?ml$/.test(name))
  .sort()
  .map((name) => ({ name, text: readFileSync(join(DIR, name), 'utf8') }));

const indentOf = (line: string) => line.length - line.trimStart().length;

// Every value of a `run:` key: the rest of the line and every more indented line after it. That
// covers a `run: |` or `run: >` block and a plain value that starts on the next line.
function runValues(text: string): string[] {
  const lines = text.split('\n');
  const values: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const match = /^( *)(- )?run:(.*)$/.exec(lines[i] ?? '');
    if (match === null) continue;
    const keyColumn = (match[1] ?? '').length + (match[2] ?? '').length;
    const rest = (match[3] ?? '').trim();
    const block: string[] = /^[|>]/.test(rest) ? [] : [rest];
    while (i + 1 < lines.length) {
      const next = lines[i + 1] ?? '';
      if (next.trim() !== '' && indentOf(next) <= keyColumn) break;
      block.push(next);
      i++;
    }
    values.push(block.join('\n').trim());
  }
  return values;
}

// Every `uses:` value that is not a local action (./...).
function remoteUses(text: string): string[] {
  return [...text.matchAll(/^ *(?:- )?uses: *(\S+)/gm)]
    .map((match) => match[1] ?? '')
    .filter((value) => !value.startsWith('./'));
}

const isPinned = (uses: string) => /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(uses);

// The jobs under `jobs:`, each with the lines of its block.
function jobs(text: string): { name: string; body: string }[] {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => /^jobs: *$/.test(line));
  if (start === -1) return [];
  const result: { name: string; body: string[] }[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      result.at(-1)?.body.push(line);
      continue;
    }
    if (indentOf(line) === 0) break;
    const key = /^ {2}([\w-]+): *$/.exec(line);
    if (key !== null) {
      result.push({ name: key[1] ?? '', body: [] });
    } else {
      result.at(-1)?.body.push(line);
    }
  }
  return result.map(({ name, body }) => ({ name, body: body.join('\n') }));
}

const hasTimeout = (body: string) => /^ {4}timeout-minutes: *[1-9]\d*$/m.test(body);

// The value of the `permissions:` key at the given indent: the rest of the line, or the more
// indented lines after it joined with ", ". Comments are dropped. undefined when there is no such key.
function permissionsAt(text: string, indent: number): string | undefined {
  const lines = text.split('\n');
  const key = new RegExp(`^ {${String(indent)}}permissions:(.*)$`);
  const index = lines.findIndex((line) => key.test(line));
  if (index === -1) return undefined;
  const rest = (key.exec(lines[index] ?? '')?.[1] ?? '').replace(/#.*$/, '').trim();
  if (rest !== '') return rest;
  const values: string[] = [];
  for (const line of lines.slice(index + 1)) {
    const value = line.replace(/#.*$/, '').trim();
    if (value === '') continue;
    if (indentOf(line) <= indent) break;
    values.push(value);
  }
  return values.join(', ');
}

const permissionsOf = (text: string) => ({
  workflow: permissionsAt(text, 0),
  jobs: Object.fromEntries(jobs(text).map((job) => [job.name, permissionsAt(job.body, 4)])),
});

// What each workflow may do. A new workflow must be added here, so its permissions are looked at.
const ALLOWED_PERMISSIONS: Record<string, ReturnType<typeof permissionsOf>> = {
  'ci.yml': { workflow: 'contents: read', jobs: { ci: undefined } },
  'commit-emails.yml': {
    workflow: '{}',
    jobs: { 'commit-emails': 'contents: read, pull-requests: read' },
  },
  'guard-files.yml': {
    workflow: '{}',
    jobs: { guard: 'contents: read, pull-requests: write', 'reviewed-sha': 'contents: read' },
  },
};

// Lines that call npx without --no-install (npx would download a package that is not installed).
const npxWithoutNoInstall = (text: string) =>
  text.split('\n').filter((line) => /\bnpx\b(?! --no-install\b)/.test(line));

describe('the helpers that read the workflows', () => {
  it('finds a run block and stops at the next key', () => {
    const text = [
      '      - name: x',
      '        run: |',
      '          echo ${{ github.head_ref }}',
      '        env:',
      '          A: ${{ github.sha }}',
      '      - run: echo b',
      '',
    ].join('\n');
    expect(runValues(text)).toEqual(['echo ${{ github.head_ref }}', 'echo b']);
  });

  it('accepts a 40 character SHA and rejects tags and short SHAs', () => {
    expect(isPinned('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1')).toBe(true);
    expect(isPinned('actions/checkout@v7')).toBe(false);
    expect(isPinned('actions/checkout@3d3c42e')).toBe(false);
  });

  it('reads the permissions of the workflow and of each job', () => {
    const text = [
      'permissions: {} # nothing',
      'jobs:',
      '  a:',
      '    permissions:',
      '      contents: read',
      '      pull-requests: write',
      '    timeout-minutes: 5',
      '  b:',
      '    runs-on: ubuntu-latest',
      '',
    ].join('\n');
    expect(permissionsOf(text)).toEqual({
      workflow: '{}',
      jobs: { a: 'contents: read, pull-requests: write', b: undefined },
    });
    expect(jobs(text).map((job) => hasTimeout(job.body))).toEqual([true, false]);
  });

  it('finds npx without --no-install', () => {
    expect(npxWithoutNoInstall('run: npx a\nrun: npx --no-install b\n')).toEqual(['run: npx a']);
  });
});

describe.each(workflows)('.github/workflows/$name', ({ name, text }) => {
  it('grants only the permissions it is allowed, at the top level and per job', () => {
    expect(text).not.toMatch(/^ *permissions: *(?:write-all|read-all)\b/m);
    expect(permissionsOf(text)).toEqual(ALLOWED_PERMISSIONS[name]);
  });

  it('pins every action to a full commit SHA', () => {
    expect(remoteUses(text).filter((value) => !isPinned(value))).toEqual([]);
  });

  // Values go to the shell through env, so a PR's text cannot become a command.
  it('has no ${{ in run', () => {
    expect(runValues(text).filter((value) => value.includes('${{'))).toEqual([]);
  });

  it('sets timeout-minutes on every job', () => {
    const found = jobs(text);
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((job) => !hasTimeout(job.body)).map((job) => job.name)).toEqual([]);
  });

  it('calls npx only with --no-install', () => {
    expect(npxWithoutNoInstall(text)).toEqual([]);
  });
});

// The list under `on.pull_request.paths`, without quotes.
function pullRequestPaths(text: string): string[] {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => /^ {2}pull_request: *$/.test(line));
  if (start === -1) return [];
  const rest = lines.slice(start + 1).filter((line) => !line.trimStart().startsWith('#'));
  if (!/^ {4}paths: *$/.test(rest[0] ?? '')) return [];
  const result: string[] = [];
  for (const line of rest.slice(1)) {
    const item = /^ {6}- (.+)$/.exec(line);
    if (item === null) break;
    result.push((item[1] ?? '').trim().replace(/^'(.*)'$/, '$1'));
  }
  return result;
}

describe('ci.yml', () => {
  const ci = workflows.find((workflow) => workflow.name === 'ci.yml')?.text ?? '';

  // Most PRs do not run CI: the agents run the dev loop themselves and comment the results.
  it('runs on a PR that changes a guard file or a dependency file, once a day, and by hand', () => {
    expect(ci).toMatch(/^ {2}pull_request:$/m);
    expect(ci).toMatch(/^ {2}schedule:$/m);
    expect(ci).toMatch(/^ {2}workflow_dispatch: *$/m);
    expect(ci).not.toMatch(/^ {2}push:/m);
    expect(pullRequestPaths(ci)).toEqual([
      ...GUARD_FILES,
      'package.json',
      'package-lock.json',
      '.nvmrc',
      '.npmrc',
    ]);
  });

  // GUARD_FILES holds a path, or a directory followed by /**, which means the same as a paths glob
  // as long as no other glob character sneaks in.
  it('writes GUARD_FILES so that each entry means the same as a paths glob', () => {
    for (const pattern of GUARD_FILES) {
      const plain = pattern.endsWith('/**') ? pattern.slice(0, -3) : pattern;
      expect(plain).toMatch(/^[\w./-]+$/);
    }
  });

  it('runs check, bundle, the browser test and the mutation test in that order', () => {
    const order = [
      'docs-only.mjs',
      'actionlint',
      'run: npm ci',
      'run: npm run check',
      'run: npm run bundle',
      'run: npm run test:e2e',
      'npx --no-install mutator --since',
    ].map((text) => ci.indexOf(text));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  // A renamed file is listed by its new name only, so moving code into docs/ would look docs-only.
  it('lists both names of a renamed file when looking for a docs-only change', () => {
    expect(ci).toContain(
      'git diff --name-only --no-renames -z HEAD^1 HEAD | node scripts/docs-only.mjs',
    );
  });

  // actionlint is downloaded from the upstream release, pinned by version and checked against its
  // SHA-256 before it is unpacked or run.
  it('pins actionlint by version and SHA-256, and checks it before running it', () => {
    expect(ci).toMatch(/^ {10}ACTIONLINT_VERSION: v\d+\.\d+\.\d+$/m);
    expect(ci).toMatch(/^ {10}ACTIONLINT_SHA256: [0-9a-f]{64}$/m);
    const script = runValues(ci).find((value) => value.includes('actionlint')) ?? '';
    expect(script.split('\n')[0]).toBe('set -euo pipefail');
    const at = (text: string) => script.indexOf(text);
    expect(at('shellcheck --version')).toBeGreaterThan(0);
    expect(at('sha256sum -c -')).toBeGreaterThan(at('curl -fsSL'));
    expect(at('tar -xzf')).toBeGreaterThan(at('sha256sum -c -'));
    expect(script.trimEnd().endsWith('"$dir/actionlint"')).toBe(true);
    expect(script).not.toContain('latest');
  });
});
