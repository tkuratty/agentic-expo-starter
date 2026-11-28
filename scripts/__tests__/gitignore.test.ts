import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Secrets and files tied to a person or an account must not be committed. `--no-index` judges the
// path by .gitignore alone, so the files do not have to exist and a tracked file does not hide a
// wrong rule.
const ROOT = join(import.meta.dirname, '..', '..');

function isIgnored(path: string): boolean {
  const result = spawnSync('git', ['check-ignore', '--no-index', '--quiet', path], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  // 0: ignored, 1: not ignored, anything else: git failed.
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`git check-ignore failed for ${path}: ${result.stderr}`);
  }
  return result.status === 0;
}

describe('.gitignore', () => {
  it.each([
    '.env',
    '.env.production',
    '.env.local',
    '.envrc',
    'credentials.json',
    '.claude/settings.local.json',
    'ios-dist.p12',
    'AuthKey_ABC.p8',
    'a.mobileprovision',
    'a.provisionprofile',
    'a.cer',
    'a.certSigningRequest',
    'a.key',
    'a.pem',
    // git worktrees of subagents run with isolation: worktree
    '.claude/worktrees/agent-1/package.json',
    // temporary copies that npm run init (scripts/init.mjs) could not remove after a failure
    'app.json.init-tmp',
    'src/app/_layout.tsx.init-tmp',
  ])('ignores %s', (path) => {
    expect(isIgnored(path)).toBe(true);
  });

  it.each(['.env.example', '.claude/settings.json', 'app.json', 'eas.json', 'package.json'])(
    'does not ignore %s',
    (path) => {
      expect(isIgnored(path)).toBe(false);
    },
  );
});
