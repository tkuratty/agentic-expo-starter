import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { copyFiles, repoFiles, tempDir } from './template-copy';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function dir(prefix: string): string {
  const path = tempDir(prefix);
  dirs.push(path);
  return path;
}

function git(root: string, ...args: string[]): void {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  expect(result.status, `git ${args.join(' ')}: ${result.stderr}`).toBe(0);
}

// A clone as a test of init makes one: node_modules is a symlink to the real one, which the
// `node_modules/` line of .gitignore does not match (a trailing slash matches only directories)
function cloneWithLinkedModules(): string {
  const root = dir('repo-files-');
  const modules = dir('repo-files-modules-');
  writeFileSync(join(modules, 'index.js'), '');
  git(root, 'init', '--quiet');
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(root, 'tracked.txt'), 'tracked');
  writeFileSync(join(root, 'deleted.txt'), 'deleted');
  git(root, 'add', '--', '.gitignore', 'tracked.txt', 'deleted.txt');
  rmSync(join(root, 'deleted.txt'));
  writeFileSync(join(root, 'new.txt'), 'new');
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(modules, join(root, 'node_modules'), linkType);
  // A nested repository, which git lists as a directory
  mkdirSync(join(root, 'nested'));
  git(join(root, 'nested'), 'init', '--quiet');
  return root;
}

describe('repoFiles', () => {
  it('lists tracked and new files, without symlinks, directories or deleted files', () => {
    const root = cloneWithLinkedModules();
    expect(repoFiles(root)).toEqual(['.gitignore', 'new.txt', 'tracked.txt']);
  });

  it('gives a list that copyFiles can copy', () => {
    const root = cloneWithLinkedModules();
    const to = dir('repo-files-copy-');
    copyFiles(repoFiles(root), to, root);
    expect(readFileSync(join(to, 'tracked.txt'), 'utf8')).toBe('tracked');
    expect(readFileSync(join(to, 'new.txt'), 'utf8')).toBe('new');
  });
});
