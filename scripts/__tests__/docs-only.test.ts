import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type * as DocsOnly from '../docs-only.mjs';
import { importScript, runScript } from './run-script';

// CI skips the browser test and the mutation test when a PR changes only documentation.
// Anything unsure must run everything, so every doubtful case here is "not docs only".
const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'docs-only.mjs');
const { isDocsOnly, isDocsPath, parseFileList } = (await importScript(SCRIPT)) as typeof DocsOnly;

describe('isDocsPath', () => {
  it.each([
    'docs/adr/0001-x.md',
    'docs/glossary.md',
    'docs/images/flow.png',
    'README.md',
    'AGENTS.md',
  ])('counts %s as documentation', (path) => {
    expect(isDocsPath(path)).toBe(true);
  });

  it.each([
    'src/domain/counter.ts',
    'docs',
    'x/docs/a.ts',
    'docsx/a.ts',
    'README.md.bak',
    'notes.mdx',
    '.github/workflows/ci.yml',
    'md',
    '',
  ])('does not count %s as documentation', (path) => {
    expect(isDocsPath(path)).toBe(false);
  });
});

describe('isDocsOnly', () => {
  it('is true when every file is documentation', () => {
    expect(isDocsOnly(['docs/adr/README.md', '.claude/skills/example/SKILL.md'])).toBe(true);
  });

  it('is false when one file is not documentation', () => {
    expect(isDocsOnly(['docs/adr/README.md', 'src/domain/counter.ts'])).toBe(false);
    expect(isDocsOnly(['src/domain/counter.ts', 'docs/adr/README.md'])).toBe(false);
  });

  it('is false when no file changed', () => {
    expect(isDocsOnly([])).toBe(false);
  });
});

describe('parseFileList', () => {
  it('splits lines and drops blank ones', () => {
    expect(parseFileList('docs/a.md\n\nsrc/b.ts\n')).toEqual(['docs/a.md', 'src/b.ts']);
  });

  it('drops a carriage return at the end of a line', () => {
    expect(parseFileList('docs/a.md\r\nREADME.md\r\n')).toEqual(['docs/a.md', 'README.md']);
  });

  it('splits only on NUL when the list is NUL separated (git diff -z)', () => {
    expect(parseFileList('a.md\nsrc/b\0docs/c.md\0')).toEqual(['a.md\nsrc/b', 'docs/c.md']);
  });

  it('keeps a carriage return inside a name', () => {
    expect(parseFileList('docs/a\rb.md\r\n')).toEqual(['docs/a\rb.md']);
  });

  it('keeps spaces in a name', () => {
    expect(parseFileList(' docs/a b.md\n')).toEqual([' docs/a b.md']);
  });

  it('is empty for empty input', () => {
    expect(parseFileList('')).toEqual([]);
  });
});

// The CLI that the workflow runs.
describe('node scripts/docs-only.mjs', () => {
  const script = join(ROOT, 'scripts', 'docs-only.mjs');
  const run = (args: string[], input?: string) =>
    spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', input: input ?? '' });

  it('reads the files from standard input', () => {
    const result = run([], 'docs/a.md\nREADME.md\n');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('true\n');
  });

  it('reads a NUL separated list (git diff -z)', () => {
    expect(run([], 'docs/a.md\0src/b.ts\0').stdout).toBe('false\n');
    expect(run([], 'docs/a.md\0README.md\0').stdout).toBe('true\n');
  });

  it('reads the files from the arguments', () => {
    expect(run(['docs/a.md', 'README.md']).stdout).toBe('true\n');
    expect(run(['docs/a.md', 'src/b.ts']).stdout).toBe('false\n');
  });

  it('prints false when no file is given', () => {
    const result = run([], '');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('false\n');
  });
});

// The same CLI, run in this process so that mutation testing sees it.
describe('docs-only.mjs in process', () => {
  const script = join(ROOT, 'scripts', 'docs-only.mjs');

  it('reads the files from standard input', async () => {
    const result = await runScript(script, { stdin: 'docs/a.md\nREADME.md\n' });
    expect(result).toEqual({ exitCode: undefined, stdout: 'true\n', stderr: '' });
    expect((await runScript(script, { stdin: 'docs/a.md\nsrc/b.ts\n' })).stdout).toBe('false\n');
  });

  it('reads a NUL separated list (git diff -z)', async () => {
    expect((await runScript(script, { stdin: 'docs/a.md\0src/b.ts\0' })).stdout).toBe('false\n');
    expect((await runScript(script, { stdin: 'docs/a.md\0README.md\0' })).stdout).toBe('true\n');
  });

  it('reads the files from the arguments, not standard input', async () => {
    const docs = await runScript(script, { args: ['docs/a.md'], stdin: 'src/b.ts\n' });
    expect(docs.stdout).toBe('true\n');
    const code = await runScript(script, { args: ['src/b.ts'], stdin: 'docs/a.md\n' });
    expect(code.stdout).toBe('false\n');
  });

  it('prints false when no file is given', async () => {
    expect(await runScript(script)).toEqual({ exitCode: undefined, stdout: 'false\n', stderr: '' });
  });

  it('does nothing when imported from another file, or with no file', async () => {
    const other = join(ROOT, 'scripts', 'other.mjs');
    const quiet = { exitCode: undefined, stdout: '', stderr: '' };
    expect(await runScript(script, { entry: other, stdin: 'docs/a.md\n' })).toEqual(quiet);
    expect(await runScript(script, { entry: null, stdin: 'docs/a.md\n' })).toEqual(quiet);
  });
});
