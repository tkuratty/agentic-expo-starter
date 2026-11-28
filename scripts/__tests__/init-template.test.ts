import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { copyFiles, INIT_SCRIPT, isInitialized, repoFiles, ROOT, tempDir } from './template-copy';

// `npm run init` on a copy of the whole repository: no template name is left anywhere, and the
// result passes `npm run check`. Skipped once the project is initialized (the template is gone).
const TEMPLATE = !isInitialized();

// Set for the `npm run check` that the last test runs, so that its Vitest does not run that test
// again inside itself.
const NESTED = 'INIT_TEMPLATE_TEST_NESTED';

const ARGS = [
  '--name',
  'Sample Notes',
  '--slug',
  'sample-notes',
  '--bundle-id',
  'io.github.someone.samplenotes',
  '--repo',
  'someone/sample-notes',
];

// The template's names. `starter` as a whole word in any case also finds `Starter` and
// `agentic-expo-starter`.
const DEFAULTS = [/com\.example\.starter/g, /agentic-expo-starter/g, /\bstarter\b/gi];

type Allowed = { file: string; reason: string; lines?: RegExp };

// Where a template name may stay after init. A file listed without `lines` may hold any number of
// them; otherwise only lines that match `lines` may.
const ALLOWED: readonly Allowed[] = [
  {
    file: 'AGENTS.md',
    reason: 'says which template the project was built from',
    lines: /^This is an Expo \/ React Native app built from `agentic-expo-starter`/,
  },
  { file: 'scripts/init.mjs', reason: 'holds the defaults it replaces' },
  { file: 'scripts/__tests__/init.test.ts', reason: 'tests the replacement of the defaults' },
  {
    file: 'scripts/__tests__/init-template.test.ts',
    reason: 'this test, which lists the defaults',
  },
  { file: 'scripts/__tests__/template-copy.ts', reason: 'tells the template from a project' },
];

type Hit = { file: string; line: number; text: string };

function findDefaults(root: string, files: readonly string[]): Hit[] {
  const hits: Hit[] = [];
  for (const file of files) {
    const allowed = ALLOWED.find((a) => a.file === file);
    if (allowed !== undefined && allowed.lines === undefined) continue;
    const lines = readFileSync(join(root, file), 'utf8').split('\n');
    lines.forEach((text, index) => {
      if (!DEFAULTS.some((pattern) => new RegExp(pattern.source, pattern.flags).test(text))) return;
      if (allowed?.lines?.test(text) === true) return;
      hits.push({ file, line: index + 1, text });
    });
  }
  return hits;
}

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function copyRepo(): { root: string; files: string[] } {
  const root = tempDir('init-repo-');
  dirs.push(root);
  const files = repoFiles();
  copyFiles(files, root);
  return { root, files };
}

function init(root: string): void {
  const result = spawnSync(process.execPath, [join(root, 'scripts/init.mjs'), ...ARGS], {
    encoding: 'utf8',
    cwd: root,
  });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}

describe('the source of init.mjs', () => {
  const source = readFileSync(INIT_SCRIPT, 'utf8');

  it('imports only these Node built-ins', () => {
    const imports = [...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual([
      'node:fs',
      'node:path',
      'node:readline/promises',
      'node:url',
      'node:util',
    ]);
  });

  it('loads no other module and reaches no network', () => {
    expect(source).not.toMatch(/\bimport\s*\(/);
    expect(source).not.toMatch(/\brequire\s*\(/);
    expect(source).not.toMatch(/\bimport\s+['"]/);
    expect(source).not.toMatch(/\b(fetch|WebSocket|XMLHttpRequest|EventSource)\b/);
    expect(source).not.toMatch(/child_process|process\.binding|process\.dlopen/);
  });
});

describe.skipIf(!TEMPLATE)('init on a copy of the repository', () => {
  it('the scan finds the defaults in the template', () => {
    const { root, files } = copyRepo();
    const hits = findDefaults(root, files);
    const where = new Set(hits.map((h) => h.file));
    for (const file of [
      'app.json',
      'package.json',
      'package-lock.json',
      'README.md',
      'README.ja.md',
      'src/app/_layout.tsx',
    ]) {
      expect(where, file).toContain(file);
    }
    // Both names in package-lock.json
    expect(hits.filter((h) => h.file === 'package-lock.json')).toHaveLength(2);
  });

  it('leaves no default in any file', () => {
    const { root, files } = copyRepo();
    init(root);
    expect(findDefaults(root, files)).toEqual([]);
  });

  it('the scan finds a default in a new file and on a new line of an allowed file', () => {
    const { root, files } = copyRepo();
    init(root);
    writeFileSync(join(root, 'docs/new.md'), 'Built with the Starter.\n');
    const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    writeFileSync(join(root, 'AGENTS.md'), `${agents}\nSee com.example.starter.\n`);
    expect(findDefaults(root, [...files, 'docs/new.md']).map((h) => h.file)).toEqual([
      'AGENTS.md',
      'docs/new.md',
    ]);
  });

  it('lists only allowed files that exist', () => {
    const files = repoFiles();
    for (const { file, reason } of ALLOWED) {
      expect(files, file).toContain(file);
      expect(reason).not.toBe('');
    }
  });

  it.skipIf(process.env[NESTED] === '1')(
    'passes npm run check afterwards',
    () => {
      const { root, files } = copyRepo();
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'), linkType);
      // A git repository, as a clone is: some checks and tests ask git
      const git = (...args: string[]) => {
        const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
        expect(result.status, `git ${args.join(' ')}: ${result.stderr}`).toBe(0);
      };
      git('init', '--quiet');
      writeFileSync(join(root, '.git/info/exclude'), '/node_modules\n');
      git('add', '--', ...files);
      git(
        '-c',
        'user.name=init test',
        '-c',
        'user.email=init-test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '--quiet',
        '-m',
        'template',
      );
      init(root);
      // On Windows npm is a .cmd that cannot start without a shell: run its JS entry point instead
      const [command, args] =
        process.platform === 'win32'
          ? [
              process.execPath,
              [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')],
            ]
          : ['npm', []];
      const check = spawnSync(command, [...args, 'run', 'check'], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, [NESTED]: '1' },
      });
      expect(check.status, `${check.stdout}\n${check.stderr}`).toBe(0);
    },
    600_000,
  );
});
