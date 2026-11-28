import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const USAGE = '[web-site] Usage: export <dir> | serve <dir> <port>\n';

function run(script: string, args: readonly string[]) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
}

// The command line of scripts/web-site.mjs. Started through a symlink to the repository, node keeps
// the link in process.argv[1] but resolves it in import.meta.url; the entry check must still run the
// command, or `npm run test:e2e` waits for a server that never starts.
describe('web-site.mjs', () => {
  it('prints the usage for an unknown command', () => {
    const result = run(join(ROOT, 'scripts', 'web-site.mjs'), ['bogus']);
    expect(result.status).toBe(2);
    expect(result.stderr).toBe(USAGE);
  });

  it('prints the usage for an unknown command, started through a symlink', () => {
    // 'junction' makes the link work on Windows without admin rights; other systems ignore it.
    const dir = mkdtempSync(join(tmpdir(), 'web-site-link-'));
    try {
      const link = join(dir, 'repo');
      symlinkSync(ROOT, link, 'junction');
      const result = run(join(link, 'scripts', 'web-site.mjs'), ['bogus']);
      expect(result.status).toBe(2);
      expect(result.stderr).toBe(USAGE);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
