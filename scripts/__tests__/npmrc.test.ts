import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The project .npmrc keeps npm from picking versions published in the last few days.
// Only the release-age settings are allowed: other keys (registry, ignore-scripts, ...) change
// where packages come from or how they are installed, and need their own decision.

const ROOT = join(import.meta.dirname, '..', '..');
const NPMRC_PATH = join(ROOT, '.npmrc');

const MIN_DAYS = 7;
const ALLOWED_KEYS = ['min-release-age', 'min-release-age-exclude[]'];

function readNpmrc(source: string): [string, string][] {
  return source.split('\n').flatMap((raw, i): [string, string][] => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) {
      return [];
    }
    const match = /^([^=\s]+)\s*=\s*(.*)$/.exec(line);
    if (match?.[1] === undefined || match[2] === undefined) {
      throw new Error(`line ${String(i + 1)}: expected "key=value", got "${line}"`);
    }
    return [[match[1], match[2]]];
  });
}

function npmrcProblems(source: string): string[] {
  const entries = readNpmrc(source);
  const problems = entries
    .filter(([key]) => !ALLOWED_KEYS.includes(key))
    .map(([key]) => `key "${key}" is not allowed`);
  const ages = entries.filter(([key]) => key === 'min-release-age').map(([, value]) => value);
  if (ages.length !== 1) {
    problems.push(`expected one min-release-age, found ${String(ages.length)}`);
  }
  for (const age of ages) {
    if (!/^\d+$/.test(age) || Number(age) < MIN_DAYS) {
      problems.push(`min-release-age must be an integer >= ${String(MIN_DAYS)}, got "${age}"`);
    }
  }
  return problems;
}

describe('npmrcProblems', () => {
  it('accepts the release-age settings', () => {
    expect(npmrcProblems('# comment\nmin-release-age=7\nmin-release-age-exclude[]=expo\n')).toEqual(
      [],
    );
    expect(npmrcProblems('min-release-age = 30')).toEqual([]);
  });

  it('rejects other keys', () => {
    expect(npmrcProblems('min-release-age=7\nregistry=https://example.com/\n')).toEqual([
      'key "registry" is not allowed',
    ]);
    expect(npmrcProblems('min-release-age=7\nignore-scripts=true\n')).toEqual([
      'key "ignore-scripts" is not allowed',
    ]);
  });

  it('rejects a missing, repeated, short or non-integer min-release-age', () => {
    expect(npmrcProblems('; nothing\n')).toEqual(['expected one min-release-age, found 0']);
    expect(npmrcProblems('min-release-age=7\nmin-release-age=0\n')).toEqual([
      'expected one min-release-age, found 2',
      'min-release-age must be an integer >= 7, got "0"',
    ]);
    expect(npmrcProblems('min-release-age=6')).toEqual([
      'min-release-age must be an integer >= 7, got "6"',
    ]);
    expect(npmrcProblems('min-release-age=7.5')).toEqual([
      'min-release-age must be an integer >= 7, got "7.5"',
    ]);
  });

  it('throws on a line it does not understand', () => {
    expect(() => npmrcProblems('min-release-age=7\n[section]\n')).toThrow(
      'line 2: expected "key=value"',
    );
  });
});

describe('.npmrc', () => {
  it('sets only an allowed min-release-age', () => {
    expect(npmrcProblems(readFileSync(NPMRC_PATH, 'utf8'))).toEqual([]);
  });

  it('is read by npm as the project min-release-age', () => {
    // Environment variables override the project config, so drop any npm_config_min_release_age*.
    // spawnSync leaves out variables whose value is undefined.
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of Object.keys(env)) {
      if (key.toLowerCase().startsWith('npm_config_min_release_age')) {
        env[key] = undefined;
      }
    }
    // On Windows npm is a .cmd that cannot start without a shell, and shell: true with an
    // argument array prints DEP0190 and leaves the arguments unescaped. Run npm's JS entry point
    // with node instead.
    const args = ['config', 'get', 'min-release-age', '--location=project'];
    const [command, commandArgs] =
      process.platform === 'win32'
        ? [
            process.execPath,
            [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), ...args],
          ]
        : ['npm', args];
    const result = spawnSync(command, commandArgs, { cwd: ROOT, env, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    const fromFile = readNpmrc(readFileSync(NPMRC_PATH, 'utf8')).find(
      ([key]) => key === 'min-release-age',
    );
    // This checks that npm finds and parses the project file. It does not check that this npm
    // version applies the setting: npm 10 also prints the raw value of a key it does not know.
    expect(result.stdout.trim()).toBe(fromFile?.[1]);
  });
});
