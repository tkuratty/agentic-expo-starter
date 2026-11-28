import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as EasBuild from '../eas-build.mjs';
import { importScript, runScript } from './run-script';

// The gate in front of `eas build` that both people and agents go through. It takes one profile
// name, checks the project ID and the git state, and calls eas with fixed arguments only, so a caller
// cannot add `-s` (--auto-submit) or anything else. No test runs eas.
const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'eas-build.mjs');
const { easBuildArgs, easCommand, findProblems, parseProfile, runEasBuild } = (await importScript(
  SCRIPT,
)) as typeof EasBuild;

const FIXED = (profile: string) => [
  'build',
  '--platform',
  'ios',
  '--profile',
  profile,
  '--non-interactive',
  '--freeze-credentials',
  '--no-wait',
];

describe('parseProfile', () => {
  it.each(['development', 'preview', 'simulator'])('accepts %s', (profile) => {
    expect(parseProfile([profile])).toEqual({ ok: true, profile });
  });

  it.each([
    [[]],
    [['production']],
    [['Development']],
    [['development ']],
    [['']],
    [['-s']],
    [['--auto-submit']],
    [['development', '-s']],
    [['development', '--auto-submit']],
    [['preview', 'simulator']],
  ])('rejects %j', (args) => {
    const result = parseProfile(args);
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty('profile');
    expect(result).toHaveProperty('message');
  });

  it('names the accepted profiles and what it got', () => {
    expect(parseProfile(['production'])).toEqual({
      ok: false,
      message:
        'Give exactly one profile name (development, preview, simulator). Got: ["production"]',
    });
  });
});

describe('easBuildArgs', () => {
  it.each(['development', 'preview', 'simulator'])('builds %s with the fixed arguments', (p) => {
    expect(easBuildArgs(p)).toEqual(FIXED(p));
  });

  it('never submits', () => {
    for (const profile of ['development', 'preview', 'simulator']) {
      const args = easBuildArgs(profile);
      expect(args).not.toContain('-s');
      expect(args).not.toContain('--auto-submit');
      expect(args.join(' ')).not.toMatch(/submit|testflight/i);
    }
  });
});

const CLEAN = { projectId: 'abc', status: '', branch: 'feature', ahead: undefined };

describe('findProblems', () => {
  it('finds none in a clean feature branch with a project ID', () => {
    expect(findProblems(CLEAN)).toEqual([]);
  });

  it('finds none on main when main is not ahead of origin/main', () => {
    expect(findProblems({ ...CLEAN, branch: 'main', ahead: 0 })).toEqual([]);
  });

  it.each([undefined, '', '   '])('reports the project ID %j', (projectId) => {
    expect(findProblems({ ...CLEAN, projectId })).toEqual([
      'EAS_PROJECT_ID is empty. Set it to the ID of your Expo project (then reopen the terminal and the app that runs the agent)',
    ]);
  });

  it('reports a working tree with changes', () => {
    expect(findProblems({ ...CLEAN, status: '?? new.txt\n' })).toEqual([
      'The working tree has uncommitted changes (git status --porcelain is not empty). Commit them first',
    ]);
  });

  it('reports git status that could not run', () => {
    expect(findProblems({ ...CLEAN, status: undefined })).toEqual([
      'Could not run git status --porcelain',
    ]);
  });

  it('reports a branch that could not be read', () => {
    expect(findProblems({ ...CLEAN, branch: undefined })).toEqual([
      'Could not read the current branch (git branch --show-current)',
    ]);
  });

  it('reports main ahead of origin/main', () => {
    expect(findProblems({ ...CLEAN, branch: 'main', ahead: 2 })).toEqual([
      'Local main is 2 commit(s) ahead of origin/main. Push first',
    ]);
    expect(findProblems({ ...CLEAN, branch: 'main', ahead: 1 })).toHaveLength(1);
  });

  it('reports main that could not be compared with origin/main', () => {
    expect(findProblems({ ...CLEAN, branch: 'main', ahead: undefined })).toEqual([
      'Could not compare main with origin/main (git rev-list --count origin/main..main)',
    ]);
  });

  it('does not compare a branch other than main', () => {
    expect(findProblems({ ...CLEAN, branch: 'mainx', ahead: 5 })).toEqual([]);
    expect(findProblems({ ...CLEAN, branch: '', ahead: 5 })).toEqual([]);
  });

  it('reports every problem at once', () => {
    expect(
      findProblems({ projectId: '', status: ' M a.ts\n', branch: 'main', ahead: 3 }),
    ).toHaveLength(3);
  });
});

describe('easCommand', () => {
  it('runs eas directly outside Windows', () => {
    for (const platform of ['darwin', 'linux']) {
      expect(easCommand({ platform, execPath: '/usr/bin/node', whereOutput: undefined })).toEqual({
        command: 'eas',
        args: [],
      });
    }
  });

  // Node does not start eas.cmd without a shell, so the CLI's own entry runs with node, as eas.cmd does
  it('runs the eas-cli entry next to eas.cmd with node on Windows', () => {
    expect(
      easCommand({
        platform: 'win32',
        execPath: 'C:\\node\\node.exe',
        whereOutput: 'C:\\npm\\eas.cmd\r\nD:\\other\\eas.cmd\r\n',
      }),
    ).toEqual({
      command: 'C:\\node\\node.exe',
      args: ['C:\\npm\\node_modules\\eas-cli\\bin\\run'],
    });
  });

  it('reads the first line of output that ends lines with a newline only', () => {
    expect(
      easCommand({
        platform: 'win32',
        execPath: 'node.exe',
        whereOutput: ' C:\\npm\\eas.cmd \nD:\\other\\eas.cmd\n',
      }),
    ).toEqual({ command: 'node.exe', args: ['C:\\npm\\node_modules\\eas-cli\\bin\\run'] });
  });

  it.each([undefined, '', '\r\n', '  \r\nC:\\npm\\eas.cmd\r\n'])(
    'finds no eas on Windows from %j',
    (whereOutput) => {
      expect(easCommand({ platform: 'win32', execPath: 'node.exe', whereOutput })).toBeUndefined();
    },
  );
});

type Exec = (command: string, args: readonly string[]) => string | undefined;

function fakeGit(answers: { status?: string; branch?: string; ahead?: string }): Exec {
  const table: Record<string, string | undefined> = {
    'git status --porcelain': answers.status,
    'git branch --show-current': answers.branch,
    'git rev-list --count origin/main..main': answers.ahead,
    'where eas.cmd': 'C:\\npm\\eas.cmd\r\n',
  };
  return (command, args) => table[[command, ...args].join(' ')];
}

describe('runEasBuild', () => {
  const clean = { status: '', branch: 'feature\n' };
  const env = { EAS_PROJECT_ID: 'abc' };

  function run(options: {
    args?: string[];
    env?: Record<string, string | undefined>;
    git?: Parameters<typeof fakeGit>[0];
    platform?: string;
    launched?: number;
  }) {
    const exec = vi.fn(fakeGit(options.git ?? clean));
    const launch = vi.fn((_command: string, _args: readonly string[]) => options.launched ?? 0);
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((message: unknown) => {
      errors.push(String(message));
    });
    const code = runEasBuild({
      args: options.args ?? ['development'],
      env: options.env ?? env,
      platform: options.platform ?? 'linux',
      execPath: '/usr/bin/node',
      exec,
      launch,
    });
    return { code, exec, launch, errors };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls eas with the fixed arguments and returns its exit code', () => {
    const result = run({ launched: 7 });
    expect(result.code).toBe(7);
    expect(result.launch).toHaveBeenCalledOnce();
    expect(result.launch).toHaveBeenCalledWith('eas', FIXED('development'));
    expect(result.errors).toEqual([]);
  });

  it('passes the profile it was given', () => {
    expect(run({ args: ['simulator'] }).launch).toHaveBeenCalledWith('eas', FIXED('simulator'));
  });

  it('returns 0 when eas succeeds', () => {
    expect(run({ launched: 0 }).code).toBe(0);
  });

  it('calls the eas-cli entry with node on Windows', () => {
    const result = run({ platform: 'win32' });
    expect(result.exec).toHaveBeenCalledWith('where', ['eas.cmd']);
    expect(result.launch).toHaveBeenCalledWith('/usr/bin/node', [
      'C:\\npm\\node_modules\\eas-cli\\bin\\run',
      ...FIXED('development'),
    ]);
  });

  it('does not look for eas.cmd outside Windows', () => {
    expect(run({}).exec).not.toHaveBeenCalledWith('where', ['eas.cmd']);
  });

  it('stops when eas cannot be found on Windows', () => {
    const exec = vi.fn((command: string, args: readonly string[]) =>
      command === 'where' ? undefined : fakeGit(clean)(command, args),
    );
    const launch = vi.fn(() => 0);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const code = runEasBuild({
      args: ['development'],
      env,
      platform: 'win32',
      execPath: 'node.exe',
      exec,
      launch,
    });
    expect(code).toBe(1);
    expect(launch).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(
      "[eas-build] eas was not found (where eas.cmd). Install the version in eas.json's cli.version with --min-release-age=7, as in docs/eas-build.md, step 1",
    );
  });

  // eas-cli is installed at the version in eas.json, never without one, and the message does not
  // repeat the version, so it cannot go stale when the version is raised.
  it('points to step 1 of docs/eas-build.md instead of an install without a version', () => {
    const exec = vi.fn((command: string, args: readonly string[]) =>
      command === 'where' ? undefined : fakeGit(clean)(command, args),
    );
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    runEasBuild({
      args: ['development'],
      env,
      platform: 'win32',
      execPath: 'node.exe',
      exec,
      launch: vi.fn(() => 0),
    });
    const message = error.mock.calls.map((call) => String(call[0])).join('\n');
    expect(message).toContain('docs/eas-build.md, step 1');
    expect(message).toContain('cli.version');
    expect(message).toContain('--min-release-age=7');
    expect(message).not.toMatch(/npm (i|install)\b/);
    expect(message).not.toMatch(/eas-cli(?!@)/);
    expect(message).not.toMatch(/\d+\.\d+/);
  });

  it('compares main with origin/main and calls eas when it is not ahead', () => {
    const result = run({ git: { status: '', branch: 'main\n', ahead: '0\n' } });
    expect(result.exec).toHaveBeenCalledWith('git', ['rev-list', '--count', 'origin/main..main']);
    expect(result.launch).toHaveBeenCalledOnce();
  });

  it('does not compare a branch other than main', () => {
    const result = run({ git: { status: '', branch: 'feature\n', ahead: '4\n' } });
    expect(result.exec).not.toHaveBeenCalledWith('git', [
      'rev-list',
      '--count',
      'origin/main..main',
    ]);
    expect(result.launch).toHaveBeenCalledOnce();
  });

  it.each([
    ['a bad profile', { args: ['production'] }],
    ['an extra argument', { args: ['development', '--auto-submit'] }],
    ['no project ID', { env: {} }],
    ['an empty project ID', { env: { EAS_PROJECT_ID: '' } }],
    ['changes in the working tree', { git: { status: ' M package.json\n', branch: 'feature\n' } }],
    ['git status that fails', { git: { branch: 'feature\n' } }],
    ['a branch that cannot be read', { git: { status: '' } }],
    ['main ahead of origin/main', { git: { status: '', branch: 'main\n', ahead: '1\n' } }],
    ['main that cannot be compared', { git: { status: '', branch: 'main\n' } }],
    ['a count that is not a number', { git: { status: '', branch: 'main\n', ahead: 'x\n' } }],
  ])('stops without calling eas for %s', (_name, options) => {
    const result = run(options);
    expect(result.code).toBe(1);
    expect(result.launch).not.toHaveBeenCalled();
    expect(result.errors.length).toBeGreaterThan(0);
    for (const line of result.errors) expect(line).toMatch(/^\[eas-build\] /);
  });

  it('does not read git for a bad profile', () => {
    expect(run({ args: [] }).exec).not.toHaveBeenCalled();
  });

  it('prints the reason and that eas was not called', () => {
    expect(run({ git: { status: '', branch: 'main\n', ahead: '2\n' } }).errors).toEqual([
      '[eas-build] Local main is 2 commit(s) ahead of origin/main. Push first',
      '[eas-build] eas build was not called',
    ]);
  });

  it('prints why the profile was rejected', () => {
    expect(run({ args: ['production'] }).errors).toEqual([
      '[eas-build] Give exactly one profile name (development, preview, simulator). Got: ["production"]',
    ]);
  });
});

// The command line, run in this process so that mutation testing sees it. child_process is
// replaced, so neither git nor eas runs.
describe('eas-build.mjs in process', () => {
  type Call = { command: string; args: readonly string[]; options: unknown };

  async function runCli(
    args: string[],
    env: Record<string, string>,
    answer: (call: Call) => { status: number | null; stdout?: string; error?: Error },
    entry?: string | null,
  ) {
    const calls: Call[] = [];
    vi.doMock('node:child_process', () => {
      const spawnSync = (command: string, spawnArgs: readonly string[], options: unknown) => {
        const call = { command, args: spawnArgs, options };
        calls.push(call);
        return { stdout: '', ...answer(call) };
      };
      return { spawnSync, default: { spawnSync } };
    });
    try {
      const result = await runScript(SCRIPT, {
        args,
        env,
        ...(entry === undefined ? {} : { entry }),
      });
      return { result, calls };
    } finally {
      vi.doUnmock('node:child_process');
    }
  }

  const cleanGit = (call: Call) => {
    const line = [call.command, ...call.args].join(' ');
    if (line === 'git status --porcelain') return { status: 0, stdout: '' };
    if (line === 'git branch --show-current') return { status: 0, stdout: 'feature\n' };
    if (line === 'where eas.cmd') return { status: 0, stdout: 'C:\\npm\\eas.cmd\r\n' };
    return { status: 5 };
  };

  it('reads git with captured output and runs eas with inherited output', async () => {
    const { result, calls } = await runCli(['preview'], { EAS_PROJECT_ID: 'abc' }, cleanGit);
    expect(result).toEqual({ exitCode: 5, stdout: '', stderr: '' });
    const git = calls.filter((call) => call.command === 'git');
    expect(git.map((call) => call.args)).toEqual([
      ['status', '--porcelain'],
      ['branch', '--show-current'],
    ]);
    for (const call of git) {
      expect(call.options).toEqual({ encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    }
    const eas = calls.at(-1);
    expect(eas?.options).toEqual({ stdio: 'inherit' });
    expect(eas?.args.slice(-FIXED('preview').length)).toEqual(FIXED('preview'));
    expect(eas?.command).toBe(process.platform === 'win32' ? process.execPath : 'eas');
  });

  it('returns 1 when eas ends without an exit code', async () => {
    const { result } = await runCli(['preview'], { EAS_PROJECT_ID: 'abc' }, (call) =>
      call.command === 'git' || call.command === 'where' ? cleanGit(call) : { status: null },
    );
    expect(result.exitCode).toBe(1);
  });

  it('returns 0 when eas succeeds', async () => {
    const { result } = await runCli(['preview'], { EAS_PROJECT_ID: 'abc' }, (call) =>
      call.command === 'git' || call.command === 'where' ? cleanGit(call) : { status: 0 },
    );
    expect(result).toEqual({ exitCode: 0, stdout: '', stderr: '' });
  });

  it('reports eas that cannot start', async () => {
    const { result } = await runCli(['preview'], { EAS_PROJECT_ID: 'abc' }, (call) =>
      call.command === 'git' || call.command === 'where'
        ? cleanGit(call)
        : { status: null, error: new Error('ENOENT') },
    );
    expect(result).toEqual({
      exitCode: 1,
      stdout: '',
      stderr: '[eas-build] Could not start eas (ENOENT)\n',
    });
  });

  it('treats a git command that fails to start or exits non-zero as unreadable', async () => {
    const failing = [{ status: 0, error: new Error('ENOENT') }, { status: 128 }];
    for (const failure of failing) {
      const { result, calls } = await runCli(['preview'], { EAS_PROJECT_ID: 'abc' }, (call) =>
        call.args[0] === 'status' ? { ...failure, stdout: '' } : cleanGit(call),
      );
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('Could not run git status --porcelain');
      expect(calls.some((call) => call.args.includes('--no-wait'))).toBe(false);
    }
  });

  it('stops without the project ID', async () => {
    const { result, calls } = await runCli(['preview'], {}, cleanGit);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('EAS_PROJECT_ID');
    expect(calls.some((call) => call.args.includes('--no-wait'))).toBe(false);
  });

  it('passes the command line arguments', async () => {
    const { result, calls } = await runCli(['preview', '-s'], { EAS_PROJECT_ID: 'abc' }, cleanGit);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('["preview","-s"]');
    expect(calls).toEqual([]);
  });

  it('does nothing when imported from another file, or with no file', async () => {
    const quiet = { exitCode: undefined, stdout: '', stderr: '' };
    const other = join(ROOT, 'scripts', 'other.mjs');
    for (const entry of [other, null]) {
      const { result, calls } = await runCli([], { EAS_PROJECT_ID: 'abc' }, cleanGit, entry);
      expect(result).toEqual(quiet);
      expect(calls).toEqual([]);
    }
  });
});
