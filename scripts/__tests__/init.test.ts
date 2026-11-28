import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as realFs from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { runInNewContext } from 'node:vm';
import { check, format, resolveConfig } from 'prettier';
import { afterAll, describe, expect, it } from 'vitest';

import type * as Init from '../init.mjs';
import { importScript, runScript } from './run-script';
import { copyFiles, INIT_SCRIPT, isInitialized, ROOT, snapshot, tempDir } from './template-copy';

// `npm run init` replaces the template's names with the user's. These tests run it on copies of the
// files it changes. Once a project is initialized, the template files are gone, so the tests that
// need them are skipped there.
const {
  EDITED_FILES,
  main,
  parseInput,
  planChanges,
  applyChanges,
  runInit,
  toTsString,
  validateBundleId,
  validateName,
  validateRepo,
  validateSlug,
  nextSteps,
} = (await importScript(INIT_SCRIPT)) as typeof Init;

const TEMPLATE = !isInitialized();

const VALID = ['--name', 'Sample Notes', '--slug', 'sample-notes'];
const VALID_ARGS = [
  ...VALID,
  '--bundle-id',
  'io.github.someone.samplenotes',
  '--repo',
  'someone/Sample-Notes',
];

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function copy(): string {
  const dir = tempDir('init-test-');
  dirs.push(dir);
  copyFiles(EDITED_FILES, dir);
  return dir;
}

type Run = { code: number; out: string; err: string; asked: string[] };

async function run(
  root: string,
  args: readonly string[],
  options: { isTTY?: boolean; answers?: string[]; fs?: Init.WriteFs } = {},
): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const asked: string[] = [];
  const answers = [...(options.answers ?? [])];
  const code = await runInit({
    args,
    root,
    isTTY: options.isTTY ?? false,
    ask: (prompt) => {
      asked.push(prompt);
      // undefined once the answers run out: the end of the input
      return Promise.resolve(answers.shift());
    },
    log: (line) => out.push(line),
    error: (line) => err.push(line),
    ...(options.fs === undefined ? {} : { fs: options.fs }),
  });
  return { code, out: out.join('\n'), err: err.join('\n'), asked };
}

type AppJson = {
  expo: {
    name: string;
    slug: string;
    scheme: string;
    ios: { bundleIdentifier: string };
    android: { package: string };
  };
};

function readJson(root: string, file: string): unknown {
  return JSON.parse(readFileSync(join(root, file), 'utf8'));
}

describe('validateName', () => {
  it.each(['Sample Notes', 'A', "Tom's Notes", 'Größe & Maß', 'x'.repeat(50), '  padded  '])(
    'accepts %j',
    (name) => {
      expect(validateName(name)).toBeUndefined();
    },
  );

  it.each([
    ['', /empty/],
    ['   ', /empty/],
    ['two\nlines', /control/],
    ['tab\there', /control/],
    ['line sep', /control/],
    ['back\\slash', /backslash/],
    ['x'.repeat(51), /50/],
    ['Starter', /template/],
    [' starter ', /template/],
  ])('rejects %j', (name, message) => {
    expect(validateName(name)).toMatch(message);
  });

  it('counts characters, not UTF-16 units', () => {
    expect(validateName('😀'.repeat(50))).toBeUndefined();
    expect(validateName('😀'.repeat(51))).toMatch(/50/);
  });
});

describe('validateSlug', () => {
  it.each(['a', 'notes', 'sample-notes', 'app2', 'a-1-b'])('accepts %j', (slug) => {
    expect(validateSlug(slug)).toBeUndefined();
  });

  it.each([
    '',
    'Notes',
    '2notes',
    '-notes',
    'notes-',
    'sample--notes',
    'sample_notes',
    'sample.notes',
    'sample notes',
    'ü',
  ])('rejects %j', (slug) => {
    expect(validateSlug(slug)).toMatch(/slug/);
  });

  it('rejects the template default', () => {
    expect(validateSlug('starter')).toMatch(/template/);
  });
});

describe('validateBundleId', () => {
  it.each(['io.github.someone.notes', 'com.Someone.Notes2', 'a.b', 'dev.x1.y2z'])(
    'accepts %j',
    (id) => {
      expect(validateBundleId(id)).toBeUndefined();
    },
  );

  it.each([
    'notes',
    '',
    '.notes',
    'io.notes.',
    'io..notes',
    'io.2notes',
    'io._notes',
    'io.some_one.notes',
    'io.some-one.notes',
    'io.someone.notes app',
    'io.someone.ñotes',
  ])('rejects the malformed %j', (id) => {
    expect(validateBundleId(id)).toMatch(/bundle ID/);
  });

  it.each([
    'io.new.notes',
    'com.someone.class',
    'true.app.x',
    'io.enum.x',
    'io.super.x',
    'io.null.x',
  ])('rejects %j, which has a Java keyword', (id) => {
    expect(validateBundleId(id)).toMatch(/Java keyword/);
  });

  it.each(['com.example.starter', 'com.example.notes', 'Com.Example.Notes', 'com.example.a.b'])(
    'rejects %j in the example namespace',
    (id) => {
      expect(validateBundleId(id)).toMatch(/com\.example/);
    },
  );

  it('accepts names that only start like the example namespace', () => {
    expect(validateBundleId('com.examples.notes')).toBeUndefined();
    expect(validateBundleId('com.exampleco.notes')).toBeUndefined();
  });
});

describe('validateRepo', () => {
  it.each([
    'someone/notes',
    'Some-One/Sample-Notes',
    'a/b',
    'a1/x.y_z-1',
    `${'a'.repeat(39)}/${'b'.repeat(100)}`,
  ])('accepts %j', (repo) => {
    expect(validateRepo(repo)).toBeUndefined();
  });

  it.each([
    'notes',
    'someone/',
    '/notes',
    'a/b/c',
    '-someone/notes',
    'someone-/notes',
    'some--one/notes',
    'some_one/notes',
    `${'a'.repeat(40)}/notes`,
    'someone/no tes',
    `someone/${'b'.repeat(101)}`,
    'someone/.',
    'someone/..',
    'someone/nötes',
  ])('rejects the malformed %j', (repo) => {
    expect(validateRepo(repo)).toMatch(/repo/);
  });

  it.each(['someone/.notes', 'someone/_notes', 'someone/node_modules', 'someone/Favicon.ico'])(
    'rejects %j, whose package name npm does not accept',
    (repo) => {
      expect(validateRepo(repo)).toMatch(/npm/);
    },
  );

  it('rejects the template name in any case', () => {
    expect(validateRepo('someone/agentic-expo-starter')).toMatch(/template/);
    expect(validateRepo('someone/Agentic-Expo-Starter')).toMatch(/template/);
  });
});

describe('parseInput', () => {
  it('reads the four options', () => {
    expect(parseInput(VALID_ARGS)).toEqual({
      ok: true,
      help: false,
      values: {
        name: 'Sample Notes',
        slug: 'sample-notes',
        bundleId: 'io.github.someone.samplenotes',
        repo: 'someone/Sample-Notes',
      },
    });
  });

  it('leaves out the options that are not given', () => {
    expect(parseInput(['--slug', 'x'])).toStrictEqual({
      ok: true,
      help: false,
      values: { slug: 'x' },
    });
    expect(Object.keys(parseInput([]))).toEqual(['ok', 'help', 'values']);
    expect(parseInput([])).toStrictEqual({ ok: true, help: false, values: {} });
  });

  it('reads --help', () => {
    expect(parseInput(['--help'])).toMatchObject({ ok: true, help: true });
  });

  it.each([[['--nme', 'x']], [['positional']], [['--name']], [['-n', 'x']]])(
    'rejects %j',
    (args) => {
      expect(parseInput(args)).toMatchObject({ ok: false });
    },
  );
});

describe('toTsString', () => {
  it.each([
    ['Sample Notes', "'Sample Notes'"],
    ["Tom's Notes", '"Tom\'s Notes"'],
    ['Say "hi"', '\'Say "hi"\''],
    ['It\'s "x"', "'It\\'s \"x\"'"],
    ["'a' \"b\" 'c'", '"\'a\' \\"b\\" \'c\'"'],
  ])('quotes %j as Prettier would', async (value, expected) => {
    expect(toTsString(value)).toBe(expected);
    const line = `const TITLE = ${expected};\n`;
    expect(await format(line, { parser: 'typescript', singleQuote: true })).toBe(line);
    // The literal evaluates to the value
    expect(runInNewContext(expected)).toBe(value);
  });
});

describe('nextSteps', () => {
  const steps = nextSteps({
    name: 'Sample Notes',
    slug: 'sample-notes',
    bundleId: 'io.github.someone.samplenotes',
    repo: 'someone/Sample-Notes',
  }).join('\n');

  it.each([
    'https://github.com/someone/Sample-Notes',
    'git remote -v',
    'human-approved',
    'in-progress',
    'needs-decision',
    'ready',
    'Dependabot',
    'eas login',
    'eas init',
    'EAS_PROJECT_ID',
    'git checkout -- app.json',
    'docs/eas-build.md',
    'enhancement, bug, decision and chore',
    'install EAS CLI at the version in eas.json',
    'EAS environment variables (development, preview)',
    'that also undoes this init',
  ])('mentions %s', (text) => {
    expect(steps).toContain(text);
  });

  it('asks to commit before eas init, which rewrites app.json', () => {
    const lower = steps.toLowerCase();
    expect(lower.indexOf('commit')).toBeGreaterThan(-1);
    expect(lower.indexOf('commit')).toBeLessThan(lower.indexOf('eas init'));
  });
});

describe.skipIf(!TEMPLATE)('runInit on a copy of the template', () => {
  it('replaces every default', async () => {
    const root = copy();
    const result = await run(root, VALID_ARGS);
    expect(result.code).toBe(0);
    expect(result.err).toBe('');

    const app = readJson(root, 'app.json') as AppJson;
    expect(app.expo.name).toBe('Sample Notes');
    expect(app.expo.slug).toBe('sample-notes');
    expect(app.expo.scheme).toBe('sample-notes');
    expect(app.expo.ios.bundleIdentifier).toBe('io.github.someone.samplenotes');
    expect(app.expo.android.package).toBe('io.github.someone.samplenotes');

    expect((readJson(root, 'package.json') as { name: string }).name).toBe('sample-notes');
    const lock = readJson(root, 'package-lock.json') as {
      name: string;
      packages: Record<string, { name?: string }>;
    };
    expect(lock.name).toBe('sample-notes');
    expect(lock.packages['']?.name).toBe('sample-notes');

    expect(readFileSync(join(root, 'src/app/_layout.tsx'), 'utf8')).toContain(
      "const TITLE = 'Sample Notes';",
    );
    for (const readme of ['README.md', 'README.ja.md']) {
      expect(readFileSync(join(root, readme), 'utf8').split('\n')[0]).toBe('# Sample-Notes');
    }
    expect(result.out).toBe(
      [
        'Initialized Sample Notes. Changed: app.json, package.json, package-lock.json, src/app/_layout.tsx, README.md, README.ja.md.',
        '',
        ...nextSteps({
          name: 'Sample Notes',
          slug: 'sample-notes',
          bundleId: 'io.github.someone.samplenotes',
          repo: 'someone/Sample-Notes',
        }),
      ].join('\n'),
    );
  });

  it('changes nothing else in the files', async () => {
    const root = copy();
    const before = snapshot(root, EDITED_FILES);
    await run(root, VALID_ARGS);
    const after = snapshot(root, EDITED_FILES);
    for (const file of EDITED_FILES) {
      // Split once: package-lock.json has tens of thousands of lines
      const beforeLines = before[file]?.split('\n') ?? [];
      const afterLines = after[file]?.split('\n') ?? [];
      const removed = beforeLines.filter((l, i) => afterLines[i] !== l);
      // Only lines that held a default changed, and the line count is the same
      expect(afterLines.length).toBe(beforeLines.length);
      for (const line of removed) expect(line).toMatch(/starter/i);
    }
  });

  it('keeps the files formatted as Prettier wants', async () => {
    const root = copy();
    await run(root, [
      '--name',
      `It's "Größe" ${'x'.repeat(34)}`,
      '--slug',
      'a',
      '--bundle-id',
      'a.b',
      '--repo',
      'a/b',
    ]);
    const config = (await resolveConfig(join(ROOT, 'package.json'))) ?? {};
    for (const file of ['app.json', 'package.json', 'src/app/_layout.tsx']) {
      const text = readFileSync(join(root, file), 'utf8');
      expect(await check(text, { ...config, filepath: join(root, file) }), file).toBe(true);
    }
    expect((readJson(root, 'app.json') as AppJson).expo.name).toBe(
      `It's "Größe" ${'x'.repeat(34)}`,
    );
  });

  it('trims the values', async () => {
    const root = copy();
    const result = await run(root, [
      '--name',
      '  Sample Notes ',
      '--slug',
      ' sample-notes',
      '--bundle-id',
      'a.b ',
      '--repo',
      ' a/b ',
    ]);
    expect(result.code).toBe(0);
    const app = readJson(root, 'app.json') as AppJson;
    expect(app.expo.name).toBe('Sample Notes');
    expect(app.expo.slug).toBe('sample-notes');
    expect(app.expo.ios.bundleIdentifier).toBe('a.b');
    expect((readJson(root, 'package.json') as { name: string }).name).toBe('b');
  });

  it.each([
    ['--name', ''],
    ['--slug', 'Bad'],
    ['--bundle-id', 'com.example.starter'],
    ['--repo', 'nope'],
  ])('writes nothing when %s is %j', async (option, value) => {
    const root = copy();
    const before = snapshot(root, EDITED_FILES);
    const args = [...VALID_ARGS];
    args[args.indexOf(option) + 1] = value;
    const result = await run(root, args);
    expect(result.code).toBe(1);
    expect(result.err).toContain(option);
    expect(result.err).toContain('Nothing was changed');
    expect(snapshot(root, EDITED_FILES)).toEqual(before);
    expect(readdirSync(root).sort()).toEqual(readdirSync(copy()).sort());
  });

  it('lists every invalid input at once', async () => {
    const root = copy();
    const result = await run(root, [
      '--name',
      '',
      '--slug',
      'X',
      '--bundle-id',
      'x',
      '--repo',
      'x',
    ]);
    expect(result.code).toBe(1);
    expect(result.err).toBe(
      [
        '--name "" is empty',
        `--slug "X" ${validateSlug('X') ?? ''}`,
        `--bundle-id "x" ${validateBundleId('x') ?? ''}`,
        '--repo "x" must be a GitHub repo as owner/name',
        'Nothing was changed.',
      ].join('\n'),
    );
  });

  it('without a terminal, fails on missing input and writes nothing', async () => {
    const root = copy();
    const before = snapshot(root, EDITED_FILES);
    const result = await run(root, VALID, { answers: ['x'] });
    expect(result.code).toBe(1);
    expect(result.asked).toEqual([]);
    expect(result.err.split('\n')[0]).toBe('Missing --bundle-id, --repo. Nothing was changed.');
    expect(result.err).toContain('Usage');
    expect(snapshot(root, EDITED_FILES)).toEqual(before);
  });

  it('in a terminal, asks only for what is missing, in order', async () => {
    const root = copy();
    const result = await run(root, ['--slug', 'sample-notes'], {
      isTTY: true,
      answers: [' Sample Notes ', 'a.b', 'a/b'],
    });
    expect(result.code).toBe(0);
    expect(result.asked).toHaveLength(3);
    expect(result.asked.every((p) => p.endsWith(': '))).toBe(true);
    expect(result.asked[0]).toMatch(/name/i);
    expect(result.asked[1]).toMatch(/bundle/i);
    expect(result.asked[2]).toMatch(/owner\/name/i);
    const app = readJson(root, 'app.json') as AppJson;
    expect(app.expo.name).toBe('Sample Notes');
    expect(app.expo.ios.bundleIdentifier).toBe('a.b');
  });

  it('in a terminal, asks nothing when everything is given', async () => {
    const root = copy();
    const result = await run(root, VALID_ARGS, { isTTY: true });
    expect(result.code).toBe(0);
    expect(result.asked).toEqual([]);
  });

  it('in a terminal, writes nothing for an invalid answer', async () => {
    const root = copy();
    const before = snapshot(root, EDITED_FILES);
    const result = await run(root, VALID, { isTTY: true, answers: ['a.b', 'not a repo'] });
    expect(result.code).toBe(1);
    expect(result.err).toContain('--repo');
    expect(snapshot(root, EDITED_FILES)).toEqual(before);
  });

  it.each([[[]], [['a.b']]])(
    'in a terminal, writes nothing when the input ends after the answers %j',
    async (answers) => {
      const root = copy();
      const before = snapshot(root, EDITED_FILES);
      const result = await run(root, VALID, { isTTY: true, answers });
      expect(result.code).toBe(1);
      expect(result.asked).toHaveLength(answers.length + 1);
      expect(result.err).toBe('The input ended before every value was given. Nothing was changed.');
      expect(result.out).toBe('');
      expect(snapshot(root, EDITED_FILES)).toEqual(before);
      expect(leftovers(root)).toEqual([]);
    },
  );

  it('stops a second run without writing', async () => {
    const root = copy();
    expect((await run(root, VALID_ARGS)).code).toBe(0);
    const before = snapshot(root, EDITED_FILES);
    const again = await run(root, [
      '--name',
      'Other',
      '--slug',
      'other',
      '--bundle-id',
      'org.other.app',
      '--repo',
      'other/other',
    ]);
    expect(again.code).toBe(1);
    expect(again.err).toMatch(/already initialized/);
    expect(snapshot(root, EDITED_FILES)).toEqual(before);
  });

  it('stops a second run even without input or a terminal', async () => {
    const root = copy();
    expect((await run(root, VALID_ARGS)).code).toBe(0);
    const again = await run(root, [], { isTTY: true });
    expect(again.code).toBe(1);
    expect(again.asked).toEqual([]);
    expect(again.err).toMatch(/already initialized/);
  });

  it.each(EDITED_FILES.filter((f) => f !== 'app.json'))(
    'writes nothing when %s no longer holds the default',
    async (file) => {
      const root = copy();
      const text = readFileSync(join(root, file), 'utf8');
      writeFileSync(
        join(root, file),
        text.replace(/agentic-expo-starter|'Starter'/, (m) =>
          m === "'Starter'" ? "'Mine'" : 'mine',
        ),
      );
      const before = snapshot(root, EDITED_FILES);
      const result = await run(root, VALID_ARGS);
      expect(result.code).toBe(1);
      expect(result.err).toContain(file);
      expect(result.err).toMatch(/found it [01]\. Nothing was changed\.$/);
      expect(snapshot(root, EDITED_FILES)).toEqual(before);
    },
  );

  it('says how often it found the text it replaces', async () => {
    const root = copy();
    const lock = readFileSync(join(root, 'package-lock.json'), 'utf8');
    writeFileSync(join(root, 'package-lock.json'), lock.replace('agentic-expo-starter', 'mine'));
    const result = await run(root, VALID_ARGS);
    expect(result.err).toBe(
      `package-lock.json does not look like the template's: expected "name": "agentic-expo-starter" 2 time(s), found it 1. Nothing was changed.`,
    );
  });

  it('writes nothing when a file is missing', async () => {
    const root = copy();
    rmSync(join(root, 'README.ja.md'));
    const before = snapshot(
      root,
      EDITED_FILES.filter((f) => f !== 'README.ja.md'),
    );
    const result = await run(root, VALID_ARGS);
    expect(result.code).toBe(1);
    expect(result.err).toContain('README.ja.md');
    expect(snapshot(root, Object.keys(before))).toEqual(before);
  });

  it('fails on an app.json that is not JSON, without writing', async () => {
    const root = copy();
    writeFileSync(join(root, 'app.json'), '{');
    const before = snapshot(root, EDITED_FILES);
    const result = await run(root, VALID_ARGS);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/^Could not read app\.json: .+\. Nothing was changed\.$/);
    expect(snapshot(root, EDITED_FILES)).toEqual(before);
  });

  it.each([1, 3, 6])(
    'restores every file when writing file %i of the temporary copies fails',
    async (failAt) => {
      const root = copy();
      const before = snapshot(root, EDITED_FILES);
      let writes = 0;
      const fs: Init.WriteFs = {
        ...realFs,
        writeFileSync: (path, data) => {
          writes++;
          if (writes === failAt) throw new Error('disk full');
          realFs.writeFileSync(path, data);
        },
      };
      const result = await run(root, VALID_ARGS, { fs });
      expect(result.code).toBe(1);
      expect(result.err).toBe('Could not write the files: disk full. Nothing was changed.');
      expect(snapshot(root, EDITED_FILES)).toEqual(before);
      expect(leftovers(root)).toEqual([]);
    },
  );

  it.each([1, 2, 6])('restores every file when renaming file %i fails', async (failAt) => {
    const root = copy();
    const before = snapshot(root, EDITED_FILES);
    let renames = 0;
    const fs: Init.WriteFs = {
      ...realFs,
      renameSync: (from, to) => {
        renames++;
        if (renames === failAt) throw new Error('rename failed');
        realFs.renameSync(from, to);
      },
    };
    const result = await run(root, VALID_ARGS, { fs });
    expect(result.code).toBe(1);
    expect(result.err).toContain('rename failed');
    expect(snapshot(root, EDITED_FILES)).toEqual(before);
    expect(leftovers(root)).toEqual([]);
  });

  it('names the files it could not restore', async () => {
    const root = copy();
    let renames = 0;
    const fs: Init.WriteFs = {
      ...realFs,
      renameSync: (from, to) => {
        renames++;
        if (renames === 3) throw new Error('rename failed');
        realFs.renameSync(from, to);
      },
      writeFileSync: (path, data) => {
        if (!path.endsWith('.init-tmp')) throw new Error('read-only');
        realFs.writeFileSync(path, data);
      },
    };
    const result = await run(root, VALID_ARGS, { fs });
    expect(result.code).toBe(1);
    expect(result.err).toBe(
      'Could not write the files: rename failed. Could not restore app.json, package.json; get them back with git checkout.',
    );
  });

  it('keeps the failure message when a temporary copy cannot be removed, and names it', async () => {
    const root = copy();
    const before = snapshot(root, EDITED_FILES);
    let writes = 0;
    const removed: string[] = [];
    const fs: Init.WriteFs = {
      ...realFs,
      writeFileSync: (path, data) => {
        writes++;
        if (writes === 4) throw new Error('disk full');
        realFs.writeFileSync(path, data);
      },
      rmSync: (path, options) => {
        removed.push(path);
        if (path.endsWith('app.json.init-tmp') || path.endsWith('package-lock.json.init-tmp')) {
          throw new Error('permission denied');
        }
        realFs.rmSync(path, options);
      },
    };
    const result = await run(root, VALID_ARGS, { fs });
    expect(result.code).toBe(1);
    expect(result.err).toBe(
      'Could not write the files: disk full. Nothing was changed. Could not remove app.json.init-tmp, package-lock.json.init-tmp; delete them by hand.',
    );
    expect(snapshot(root, EDITED_FILES)).toEqual(before);
    // It still tries every temporary copy, and removes the ones it can
    expect(removed).toEqual(EDITED_FILES.map((f) => join(root, f) + '.init-tmp'));
    expect(leftovers(root).sort()).toEqual(
      ['app.json.init-tmp', 'package-lock.json.init-tmp'].map((f) => join(root, f)),
    );
  });

  it('names the files it could not restore and the copies it could not remove', async () => {
    const root = copy();
    let renames = 0;
    const fs: Init.WriteFs = {
      ...realFs,
      renameSync: (from, to) => {
        renames++;
        if (renames === 2) throw new Error('rename failed');
        realFs.renameSync(from, to);
      },
      writeFileSync: (path, data) => {
        if (!path.endsWith('.init-tmp')) throw new Error('read-only');
        realFs.writeFileSync(path, data);
      },
      rmSync: (path) => {
        // A value that is not an Error
        if (path.endsWith('README.md.init-tmp')) throw JSON.parse('"busy"');
      },
    };
    const result = await run(root, VALID_ARGS, { fs });
    expect(result.code).toBe(1);
    expect(result.err).toBe(
      'Could not write the files: rename failed. Could not restore app.json; get them back with git checkout. Could not remove README.md.init-tmp; delete them by hand.',
    );
  });

  it.each(['{}', '{"expo": {}}'])(
    'treats an app.json without the bundle identifier (%s) as initialized',
    async (text) => {
      const root = copy();
      writeFileSync(join(root, 'app.json'), text);
      const result = await run(root, VALID_ARGS);
      expect(result.code).toBe(1);
      expect(result.err).toMatch(/already initialized/);
    },
  );

  it('in a terminal, asks for every value when none is given', async () => {
    const root = copy();
    const result = await run(root, [], {
      isTTY: true,
      answers: ['Sample Notes', 'sample-notes', 'a.b', 'a/b'],
    });
    expect(result.code).toBe(0);
    expect(result.asked.map((p) => /name|slug|bundle|owner/i.exec(p)?.[0].toLowerCase())).toEqual([
      'name',
      'slug',
      'bundle',
      'owner',
    ]);
    expect((readJson(root, 'app.json') as AppJson).expo.scheme).toBe('sample-notes');
  });

  it('reports a failure that is not an Error', async () => {
    const root = copy();
    const fs: Init.WriteFs = {
      ...realFs,
      writeFileSync: () => {
        // Code may throw any value, not only an Error: here a string
        throw JSON.parse('"odd failure"');
      },
    };
    const result = await run(root, VALID_ARGS, { fs });
    expect(result.err).toBe('Could not write the files: odd failure. Nothing was changed.');
  });

  it('plans all files before writing any', () => {
    const root = copy();
    const plan = planChanges(root, {
      name: 'Sample Notes',
      slug: 'sample-notes',
      bundleId: 'a.b',
      repo: 'a/b',
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.files.map((f) => f.file)).toEqual(EDITED_FILES);
    for (const f of plan.files) {
      expect(f.original).toBe(readFileSync(join(root, f.file), 'utf8'));
      expect(f.content).not.toBe(f.original);
    }
  });
});

describe('applyChanges', () => {
  it('writes the planned content', () => {
    const root = tempDir('init-apply-');
    dirs.push(root);
    writeFileSync(join(root, 'a.txt'), 'old a');
    writeFileSync(join(root, 'b.txt'), 'old b');
    const result = applyChanges([
      { file: 'a.txt', path: join(root, 'a.txt'), original: 'old a', content: 'new a' },
      { file: 'b.txt', path: join(root, 'b.txt'), original: 'old b', content: 'new b' },
    ]);
    expect(result).toEqual({ ok: true });
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('new a');
    expect(readFileSync(join(root, 'b.txt'), 'utf8')).toBe('new b');
    expect(readdirSync(root).sort()).toEqual(['a.txt', 'b.txt']);
  });
});

describe.skipIf(!TEMPLATE)('main', () => {
  type Opened = { input: unknown; output: unknown };

  // main with node:readline on in-process streams: `stdin` is a PassThrough the test writes the
  // typed or pasted text to, and ends for Ctrl+D
  function runMain(
    root: string,
    args: readonly string[],
    options: { isTTY?: boolean; typed?: string; end?: boolean } = {},
  ) {
    const stdin = Object.assign(new PassThrough(), { isTTY: options.isTTY });
    const stdout = new PassThrough();
    const shown: string[] = [];
    stdout.on('data', (chunk: Buffer) => shown.push(chunk.toString()));
    const opened: Opened[] = [];
    let closed = 0;
    const err: string[] = [];
    const out: string[] = [];
    if (options.typed !== undefined) stdin.write(options.typed);
    if (options.end === true) stdin.end();
    const promise = main({
      args,
      scriptDir: join(root, 'scripts'),
      stdin,
      stdout,
      log: (line) => out.push(line),
      error: (line) => err.push(line),
      createInterface: (openOptions) => {
        opened.push(openOptions);
        const rl = createInterface(openOptions);
        rl.on('close', () => {
          closed++;
        });
        return rl;
      },
    });
    return { promise, stdin, stdout, shown, opened, err, out, closed: () => closed };
  }

  it('changes the project that holds the script directory', async () => {
    const root = copy();
    const run = runMain(root, VALID_ARGS);
    expect(await run.promise).toBe(0);
    expect((readJson(root, 'app.json') as AppJson).expo.slug).toBe('sample-notes');
    expect(run.opened).toEqual([]);
    expect(run.closed()).toBe(0);
  });

  it.each([undefined, false])(
    'with isTTY %s, asks nothing and fails on missing input',
    async (isTTY) => {
      const root = copy();
      const before = snapshot(root, EDITED_FILES);
      const run = runMain(root, VALID, { isTTY, typed: 'a.b\na/b\n' });
      expect(await run.promise).toBe(1);
      expect(run.err.join('\n')).toContain('Missing --bundle-id, --repo.');
      expect(run.opened).toEqual([]);
      expect(snapshot(root, EDITED_FILES)).toEqual(before);
    },
  );

  it('in a terminal, opens one prompt on the first question and closes it', async () => {
    const root = copy();
    const run = runMain(root, VALID, { isTTY: true });
    run.stdin.write('a.b\n');
    // The second answer comes after the first question has been answered, as a person types it
    await new Promise((resolve) => setTimeout(resolve, 10));
    run.stdin.write('a/b\n');
    expect(await run.promise).toBe(0);
    expect(run.opened).toHaveLength(1);
    expect(run.opened[0]?.input).toBe(run.stdin);
    expect(run.opened[0]?.output).toBe(run.stdout);
    expect(run.closed()).toBe(1);
    expect((readJson(root, 'app.json') as AppJson).expo.ios.bundleIdentifier).toBe('a.b');
    expect((readJson(root, 'package.json') as { name: string }).name).toBe('b');
  });

  it('shows each question before reading its answer', async () => {
    const root = copy();
    const run = runMain(root, VALID, { isTTY: true, typed: 'a.b\na/b\n' });
    expect(await run.promise).toBe(0);
    const shown = run.shown.join('');
    expect(shown).toMatch(/^iOS bundle identifier[^\n]*: GitHub repository \(owner\/name\): $/);
  });

  it('in a terminal, opens no prompt when everything is given', async () => {
    const root = copy();
    const run = runMain(root, VALID_ARGS, { isTTY: true });
    expect(await run.promise).toBe(0);
    expect(run.opened).toEqual([]);
  });

  it('keeps every line of answers pasted at once, in order', async () => {
    const root = copy();
    const run = runMain(root, [], {
      isTTY: true,
      typed: 'Sample Notes\nsample-notes\nio.x.notes\nsomeone/Notes-App\n',
    });
    expect(await run.promise).toBe(0);
    const app = readJson(root, 'app.json') as AppJson;
    expect(app.expo.name).toBe('Sample Notes');
    expect(app.expo.slug).toBe('sample-notes');
    expect(app.expo.ios.bundleIdentifier).toBe('io.x.notes');
    expect((readJson(root, 'package.json') as { name: string }).name).toBe('notes-app');
    expect(run.closed()).toBe(1);
  });

  it('keeps pasted answers that arrive in one chunk after the first question', async () => {
    const root = copy();
    const run = runMain(root, VALID, { isTTY: true });
    await new Promise((resolve) => setTimeout(resolve, 10));
    run.stdin.write('a.b\r\na/b\r\nextra line\n');
    expect(await run.promise).toBe(0);
    expect((readJson(root, 'app.json') as AppJson).expo.ios.bundleIdentifier).toBe('a.b');
    expect((readJson(root, 'package.json') as { name: string }).name).toBe('b');
    expect(run.closed()).toBe(1);
  });

  it.each([
    ['nothing', ''],
    ['one answer of two', 'a.b\n'],
    ['one answer without a newline', 'a.b'],
  ])(
    'when the input ends after %s, closes the prompt, writes nothing and exits 1',
    async (_, typed) => {
      const root = copy();
      const before = snapshot(root, EDITED_FILES);
      const run = runMain(root, VALID, { isTTY: true, typed, end: true });
      expect(await run.promise).toBe(1);
      expect(run.err).toEqual([
        'The input ended before every value was given. Nothing was changed.',
      ]);
      expect(run.out).toEqual([]);
      expect(run.closed()).toBe(1);
      expect(snapshot(root, EDITED_FILES)).toEqual(before);
      expect(leftovers(root)).toEqual([]);
    },
  );

  it('takes a last line without a newline at the end of the input as the last answer', async () => {
    const root = copy();
    const run = runMain(root, VALID, { isTTY: true, typed: 'a.b\na/b', end: true });
    expect(await run.promise).toBe(0);
    expect((readJson(root, 'package.json') as { name: string }).name).toBe('b');
    expect(run.closed()).toBe(1);
  });

  it('closes the prompt when the run fails after it opened, and passes the error on', async () => {
    const root = copy();
    const before = snapshot(root, EDITED_FILES);
    const stdin = Object.assign(new PassThrough(), { isTTY: true });
    let closed = 0;
    const promise = main({
      args: VALID,
      scriptDir: join(root, 'scripts'),
      stdin,
      stdout: new PassThrough(),
      log: () => undefined,
      error: () => undefined,
      createInterface: () => ({
        on: () => undefined,
        setPrompt: () => undefined,
        prompt: () => undefined,
        close: () => {
          closed++;
        },
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(new Error('read failed')),
        }),
      }),
    });
    await expect(promise).rejects.toThrow('read failed');
    expect(closed).toBe(1);
    expect(snapshot(root, EDITED_FILES)).toEqual(before);
  });
});

function leftovers(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.init-tmp')) found.push(path);
    }
  };
  walk(root);
  return found;
}

describe('the command line', () => {
  it('prints the usage for --help', async () => {
    const result = await runScript(INIT_SCRIPT, { args: ['--help'] });
    expect(result.exitCode ?? 0).toBe(0);
    expect(result.stdout).toContain('npm run init -- --name');
  });

  it('prints the usage for an unknown option', async () => {
    const result = await runScript(INIT_SCRIPT, { args: ['--nme', 'x'] });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Usage');
  });

  it('does not run when node starts with no file', async () => {
    const result = await runScript(INIT_SCRIPT, { args: ['--help'], entry: null });
    expect(result).toEqual({ exitCode: undefined, stdout: '', stderr: '' });
  });

  it('does not run when imported', async () => {
    const result = await runScript(INIT_SCRIPT, { args: ['--help'], entry: join(ROOT, 'x.mjs') });
    expect(result).toEqual({ exitCode: undefined, stdout: '', stderr: '' });
  });

  it.skipIf(!TEMPLATE)('without a terminal, fails on missing input and writes nothing', () => {
    const root = copy();
    copyFiles(['scripts/init.mjs'], root);
    const before = snapshot(root, EDITED_FILES);
    const result = spawnSync(process.execPath, [join(root, 'scripts/init.mjs'), ...VALID], {
      encoding: 'utf8',
      input: 'io.x.y\nsomeone/x\n',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--bundle-id');
    expect(snapshot(root, EDITED_FILES)).toEqual(before);
  });

  it.skipIf(!TEMPLATE)('changes the files next to the script, from any directory', () => {
    const root = copy();
    copyFiles(['scripts/init.mjs'], root);
    const result = spawnSync(process.execPath, [join(root, 'scripts/init.mjs'), ...VALID_ARGS], {
      encoding: 'utf8',
      cwd: copy(),
    });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect((readJson(root, 'app.json') as AppJson).expo.slug).toBe('sample-notes');
    expect(existsSync(join(root, 'scripts/init.mjs'))).toBe(true);
  });
});
