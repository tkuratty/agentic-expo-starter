import { spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// Helpers for the tests of scripts/init.mjs that work on a copy of the repository.

export const ROOT = join(import.meta.dirname, '..', '..');
export const INIT_SCRIPT = join(ROOT, 'scripts', 'init.mjs');

/** Whether `npm run init` has already run in `root` (the template's bundle ID is gone). */
export function isInitialized(root: string = ROOT): boolean {
  const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')) as {
    expo?: { ios?: { bundleIdentifier?: unknown } };
  };
  return app.expo?.ios?.bundleIdentifier !== 'com.example.starter';
}

/**
 * The files of the repository: tracked ones, and new ones git does not ignore (so that a file added
 * in a change is covered before it is committed). Deleted files, symlinks and directories are left
 * out: git lists a symlinked node_modules (the `node_modules/` line of .gitignore matches only a
 * directory) and a nested repository, and neither can be copied as a file.
 */
export function repoFiles(root: string = ROOT): string[] {
  const result = spawnSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {
      cwd: root,
      encoding: 'utf8',
    },
  );
  if (result.status !== 0) throw new Error(`git ls-files failed: ${result.stderr}`);
  const files = result.stdout
    .split('\0')
    .filter(
      (f) => f !== '' && lstatSync(join(root, f), { throwIfNoEntry: false })?.isFile() === true,
    );
  return [...new Set(files)].sort();
}

export function copyFiles(files: readonly string[], to: string, from: string = ROOT): void {
  for (const file of files) {
    mkdirSync(dirname(join(to, file)), { recursive: true });
    copyFileSync(join(from, file), join(to, file));
  }
}

export function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** The content of each file, to compare before and after a run. */
export function snapshot(root: string, files: readonly string[]): Record<string, string> {
  return Object.fromEntries(files.map((f) => [f, readFileSync(join(root, f), 'utf8')]));
}
