import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';

// What scripts/dev-env.mjs reports on each host. It runs its CLI on import, so the tests read its
// capabilities through `--json`, with the host set through a preloaded hook that replaces
// process.platform, and PATH set to directories of fake commands.
const SCRIPT = join(import.meta.dirname, '..', 'dev-env.mjs');

type Capability = { id: string; label: string; ok: boolean; why: string; instead?: string };
type Report = { host: string; capabilities: Capability[] };

function onHost(
  platform: NodeJS.Platform,
  extra: Record<string, string> = {},
  cwd?: string,
): Report {
  const dir = mkdtempSync(join(tmpdir(), 'dev-env-host-'));
  try {
    const hook = join(dir, 'platform.cjs');
    writeFileSync(
      hook,
      `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });`,
    );
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_OPTIONS: `--require "${hook.replaceAll('\\', '/')}"`,
    };
    delete env['CLAUDE_CODE_REMOTE'];
    delete env['CI'];
    Object.assign(env, extra);
    const result = spawnSync(process.execPath, [SCRIPT, '--json'], { encoding: 'utf8', env, cwd });
    expect(result.status).toBe(0);
    return JSON.parse(result.stdout) as Report;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function capOn(platform: NodeJS.Platform, id: string, extra: Record<string, string> = {}) {
  const cap = onHost(platform, extra).capabilities.find((c) => c.id === id);
  if (cap === undefined) throw new Error(`no ${id} capability`);
  return cap;
}

type Fake = { output: string[]; status: number; hang?: boolean };

/**
 * Runs `run` with a directory that holds only the given fake commands, as shell scripts, so that a
 * PATH of that directory decides what the machine has. A fake leaves `<name>.called` when started.
 */
function withFakes<T>(fakes: Record<string, Fake>, run: (bin: string) => T): T {
  const bin = mkdtempSync(join(tmpdir(), 'dev-env-fakes-'));
  try {
    for (const [name, fake] of Object.entries(fakes)) {
      writeFileSync(
        join(bin, name),
        [
          '#!/bin/sh',
          `: > "${join(bin, `${name}.called`)}"`,
          ...fake.output.map((line) => `printf '%s\\n' '${line}'`),
          ...(fake.hang === true ? ['while :; do :; done'] : []),
          `exit ${String(fake.status)}`,
        ].join('\n'),
        { mode: 0o755 },
      );
    }
    return run(bin);
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
}

const XCODE: Fake = { output: ['/Applications/Xcode.app/Contents/Developer'], status: 0 };
const VERSION: Fake = { output: ['Xcode 26.1', 'Build version 17B55'], status: 0 };
const BUILD_SCRIPTS = ['npm run build:ios:cloud', 'build:ios:preview', 'build:ios:simulator'];
const REMOTE: Record<string, string>[] = [{ CLAUDE_CODE_REMOTE: 'true' }, { CI: 'true' }];

describe('the host', () => {
  it.each([
    ['darwin', {}, 'mac'],
    ['win32', {}, 'windows'],
    ['linux', {}, 'linux'],
    ['linux', { CLAUDE_CODE_REMOTE: 'true' }, 'cloud'],
    ['linux', { CI: 'true' }, 'ci'],
    ['darwin', { CI: 'true' }, 'ci'],
  ] as const)('reads %s with %j as %s', (platform, extra, host) => {
    expect(onHost(platform, extra, undefined).host).toBe(host);
  });
});

describe('the eas capability', () => {
  it('says how to install EAS CLI and which scripts to use, on a local machine', () => {
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      const eas = capOn(platform, 'eas', { PATH: '' });
      expect(eas.ok).toBe(false);
      expect(eas.instead).toContain('cli.version');
      expect(eas.instead).toContain('--min-release-age=7');
      for (const script of BUILD_SCRIPTS) expect(eas.instead).toContain(script);
      // No version number: it lives in eas.json
      expect(eas.instead).not.toMatch(/\d+\.\d+/);
    }
  });

  it('cannot run in the cloud or on CI', () => {
    for (const extra of REMOTE) {
      const eas = capOn('linux', 'eas', extra);
      expect(eas.ok).toBe(false);
      expect(eas.instead).toMatch(/^On a local machine: /);
    }
  });

  it.runIf(process.platform !== 'win32')(
    'can run with eas on PATH locally, but not in the cloud or on CI',
    () => {
      const bin = mkdtempSync(join(tmpdir(), 'dev-env-eas-'));
      try {
        writeFileSync(join(bin, 'eas'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
        const PATH = [bin, process.env['PATH'] ?? ''].join(delimiter);
        for (const platform of ['darwin', 'linux'] as const) {
          expect(capOn(platform, 'eas', { PATH }).ok).toBe(true);
        }
        for (const extra of REMOTE)
          expect(capOn('linux', 'eas', { PATH, ...extra }).ok).toBe(false);
      } finally {
        rmSync(bin, { recursive: true, force: true });
      }
    },
  );
});

// Without a Mac, iOS builds go to EAS Build: the simulator build without the Apple Developer
// Program, and internal distribution for an iPhone with it.
describe('iOS without a Mac', () => {
  it.each([
    ['win32', {}],
    ['linux', {}],
    ['linux', { CLAUDE_CODE_REMOTE: 'true' }],
    ['linux', { CI: 'true' }],
    ['darwin', { CI: 'true' }],
  ] as const)('on %s %j, points to EAS Build', (platform, extra) => {
    const ios = capOn(platform, 'ios-local-build', extra);
    expect(ios.ok).toBe(false);
    expect(ios.why).toBe('needs a Mac with Xcode');
    for (const part of [
      'npm run build:ios:simulator',
      'npm run build:ios:cloud or build:ios:preview',
      'Apple Developer Program',
      'internal distribution',
      'docs/eas-build.md, step 5',
      'npm start',
    ]) {
      expect(ios.instead).toContain(part);
    }
  });

  it('on Windows, can check on a device only with a development build', () => {
    const device = capOn('win32', 'device');
    expect(device.ok).toBe(false);
    expect(device.why).toContain('development build');
    expect(device.instead).toContain('npm run build:ios:cloud');
  });

  it('in the cloud and on CI, cannot check on a device', () => {
    for (const extra of REMOTE) {
      const device = capOn('linux', 'device', extra);
      expect(device.ok).toBe(false);
      expect(device.why).toBe('no screen and no device here');
    }
  });
});

// A Mac with only the Command Line Tools also has /usr/bin/xcodebuild, a shim that fails, so the path
// from xcode-select tells Xcode apart, and xcodebuild -version confirms it. The fakes are shell scripts.
describe.skipIf(process.platform === 'win32')('iOS on a Mac', () => {
  const iosOn = (fakes: { 'xcode-select'?: Fake; xcodebuild?: Fake }) =>
    withFakes(fakes, (bin) => {
      const cap = onHost('darwin', { PATH: bin }).capabilities.find(
        (c) => c.id === 'ios-local-build',
      );
      if (cap === undefined) throw new Error('no ios-local-build capability');
      const called = (name: string) => existsSync(join(bin, `${name}.called`));
      return { cap, xcodebuildCalled: called('xcodebuild') };
    });

  it('can build when Xcode is selected and works', () => {
    const { cap } = iosOn({ 'xcode-select': XCODE, xcodebuild: VERSION });
    expect(cap.ok).toBe(true);
    expect(cap.why).toBe('Xcode found (Xcode 26.1)');
  });

  it('cannot build with only the Command Line Tools, and does not start xcodebuild', () => {
    const { cap, xcodebuildCalled } = iosOn({
      'xcode-select': { output: ['/Library/Developer/CommandLineTools'], status: 0 },
      xcodebuild: VERSION,
    });
    expect(cap.ok).toBe(false);
    expect(cap.why).toContain('only the Command Line Tools');
    expect(cap.instead).toContain('Install Xcode from the App Store');
    expect(xcodebuildCalled).toBe(false);
  });

  it('cannot build when xcode-select fails or hangs', () => {
    for (const fake of [
      { output: [], status: 2 },
      { ...XCODE, hang: true },
    ]) {
      const { cap, xcodebuildCalled } = iosOn({ 'xcode-select': fake, xcodebuild: VERSION });
      expect(cap.ok).toBe(false);
      expect(cap.why).toContain('xcode-select --print-path failed');
      expect(xcodebuildCalled).toBe(false);
    }
  });

  it('cannot build when xcodebuild fails', () => {
    const { cap } = iosOn({ 'xcode-select': XCODE, xcodebuild: { output: [], status: 69 } });
    expect(cap.ok).toBe(false);
    expect(cap.why).toContain('xcodebuild -version failed');
  });
});

describe('the web capability', () => {
  it('can use the browser only when @playwright/test is in node_modules', () => {
    const project = mkdtempSync(join(tmpdir(), 'dev-env-web-'));
    try {
      const web = () => onHost('linux', {}, project).capabilities.find((c) => c.id === 'web');
      expect(web()?.why).toBe('no node_modules');
      mkdirSync(join(project, 'node_modules'));
      expect(web()?.ok).toBe(false);
      const fake = join(project, 'node_modules', '@playwright', 'test');
      mkdirSync(fake, { recursive: true });
      writeFileSync(join(fake, 'package.json'), '{"name":"@playwright/test"}');
      expect(web()?.ok).toBe(true);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
});

describe('require and run-if', () => {
  const run = (args: string[], cwd?: string) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', cwd });

  it('require fails with the alternative when the task cannot run', () => {
    const project = mkdtempSync(join(tmpdir(), 'dev-env-require-'));
    try {
      const result = run(['require', 'deps'], project);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('[dev-env] Instead: Run npm ci');
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it('stops on an unknown task', () => {
    expect(run(['require', 'nope']).status).toBe(2);
  });

  it('run-if returns the exit code of the command', () => {
    expect(run(['run-if', 'node', '--', 'node', '-e', 'process.exit(3)']).status).toBe(3);
  });

  it('run-if passes arguments as they are, without a shell', () => {
    const args = ['a b', 'x&echo y', '"q"', '%PATH%', '$HOME', '|'];
    const result = run([
      'run-if',
      'node',
      '--',
      'node',
      '-e',
      'process.stdout.write(JSON.stringify(process.argv.slice(1)))',
      ...args,
    ]);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual(args);
  });

  it('run-if fails with a [dev-env] line when the command cannot start', () => {
    const result = run(['run-if', 'node', '--', 'starter-no-such-command']);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^\[dev-env\] Could not start: starter-no-such-command/m);
  });

  it('run-if runs npm', () => {
    const result = run(['run-if', 'node', '--', 'npm', '--version']);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('run-if skips with success when the task cannot run', () => {
    const project = mkdtempSync(join(tmpdir(), 'dev-env-skip-'));
    try {
      const result = run(['run-if', 'deps', '--', 'node', '-e', 'process.exit(3)'], project);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('[dev-env] Skipped: Installed dependencies');
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
});
