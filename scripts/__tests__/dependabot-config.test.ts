import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Dependabot is used for security updates only. Version updates are stopped with
// `open-pull-requests-limit: 0` on every `updates` entry; that option does not limit security update
// PRs. This fails when an entry is added without the limit. The file is read as text: it must keep
// the block style, one `- package-ecosystem:` line per entry.
const config = readFileSync(
  join(import.meta.dirname, '..', '..', '.github', 'dependabot.yml'),
  'utf8',
);

describe('.github/dependabot.yml', () => {
  it('sets open-pull-requests-limit: 0 on every entry, and no other limit', () => {
    const entries = config.match(/^ {2}- package-ecosystem: /gm) ?? [];
    expect(entries.length).toBeGreaterThan(0);
    const limits = config.match(/^ +open-pull-requests-limit:.*$/gm) ?? [];
    expect(limits).toEqual(entries.map(() => '    open-pull-requests-limit: 0'));
  });

  // The actions are pinned by SHA, and updating them changes the guard files (.github/workflows/)
  it('does not update GitHub Actions', () => {
    expect(config).not.toMatch(/package-ecosystem: *['"]?github-actions/);
  });
});
