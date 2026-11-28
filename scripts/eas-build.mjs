#!/usr/bin/env node
// The gate in front of `eas build`. The build scripts in package.json (build:ios:cloud,
// build:ios:preview, build:ios:simulator) run it after `dev-env.mjs require eas`, for people and
// agents alike.
//
// It takes one profile name (development, preview or simulator) and nothing else, and calls eas with
// fixed arguments: `build --platform ios --profile <name> --non-interactive --freeze-credentials
// --no-wait`. A caller cannot add `-s` (--auto-submit) or any other option: nothing goes to App Store
// Connect, and --freeze-credentials keeps the build from making or changing the signing credentials,
// which the owner of the Apple account manages. Before eas it checks that EAS_PROJECT_ID is set, that
// the working tree has no changes, and, on main, that main has no commit origin/main lacks. If any
// check fails it prints why and does not call eas.
//
// Usage: node scripts/eas-build.mjs <development|preview|simulator>
// The exit code is eas's, or 1 when a check fails.
import { spawnSync } from 'node:child_process';
import { win32 } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PROFILES = ['development', 'preview', 'simulator'];

const PREFIX = '[eas-build]';

/**
 * @param {readonly string[]} args
 * @returns {{ ok: true, profile: string } | { ok: false, message: string }}
 */
export function parseProfile(args) {
  const [profile] = args;
  if (args.length === 1 && profile !== undefined && PROFILES.includes(profile)) {
    return { ok: true, profile };
  }
  return {
    ok: false,
    message: `Give exactly one profile name (${PROFILES.join(', ')}). Got: ${JSON.stringify(args)}`,
  };
}

/**
 * The only arguments eas is called with.
 * @param {string} profile
 * @returns {string[]}
 */
export function easBuildArgs(profile) {
  return [
    'build',
    '--platform',
    'ios',
    '--profile',
    profile,
    '--non-interactive',
    '--freeze-credentials',
    '--no-wait',
  ];
}

/**
 * Why eas must not be called. An undefined git value is a git command that did not run.
 * `ahead` is read only on main.
 * @param {{ projectId: string | undefined, status: string | undefined, branch: string | undefined, ahead: number | undefined }} facts
 * @returns {string[]}
 */
export function findProblems({ projectId, status, branch, ahead }) {
  /** @type {string[]} */
  const problems = [];
  if (projectId === undefined || projectId.trim() === '') {
    problems.push(
      'EAS_PROJECT_ID is empty. Set it to the ID of your Expo project (then reopen the terminal and the app that runs the agent)',
    );
  }
  if (status === undefined) {
    problems.push('Could not run git status --porcelain');
  } else if (status !== '') {
    problems.push(
      'The working tree has uncommitted changes (git status --porcelain is not empty). Commit them first',
    );
  }
  if (branch === undefined) {
    problems.push('Could not read the current branch (git branch --show-current)');
  } else if (branch === 'main') {
    if (ahead === undefined) {
      problems.push(
        'Could not compare main with origin/main (git rev-list --count origin/main..main)',
      );
    } else if (ahead > 0) {
      problems.push(`Local main is ${String(ahead)} commit(s) ahead of origin/main. Push first`);
    }
  }
  return problems;
}

/**
 * How to start eas without a shell. Outside Windows, eas is started by name from PATH and
 * `whereOutput` is not read; whether eas is there is not checked, so a missing eas shows up as a
 * failure to start in `launch`. Node does not start eas.cmd without a shell on Windows, so there the
 * eas-cli entry (node_modules/eas-cli/bin/run) next to the first eas.cmd that `where eas.cmd` printed
 * runs with node (`execPath`), as eas.cmd itself does; whether that entry exists is not checked
 * either. Undefined on Windows when `where eas.cmd` failed (`whereOutput` is undefined) or its first
 * line is blank.
 * @param {{ platform: string, execPath: string, whereOutput: string | undefined }} input
 * @returns {{ command: string, args: string[] } | undefined}
 */
export function easCommand({ platform, execPath, whereOutput }) {
  if (platform !== 'win32') return { command: 'eas', args: [] };
  const first = whereOutput?.split(/\r?\n/)[0]?.trim();
  if (first === undefined || first === '') return undefined;
  return {
    command: execPath,
    args: [win32.join(win32.dirname(first), 'node_modules', 'eas-cli', 'bin', 'run')],
  };
}

/**
 * @typedef {(command: string, args: readonly string[]) => string | undefined} Exec
 *   standard output of a command that exited with 0, or undefined
 * @typedef {(command: string, args: readonly string[]) => number} Launch
 *   runs a command with the terminal's input and output, and returns its exit code
 */

/**
 * @param {{ args: readonly string[], env: Record<string, string | undefined>, platform: string, execPath: string, exec: Exec, launch: Launch }} input
 * @returns {number} the exit code
 */
export function runEasBuild({ args, env, platform, execPath, exec, launch }) {
  const parsed = parseProfile(args);
  if (!parsed.ok) {
    console.error(`${PREFIX} ${parsed.message}`);
    return 1;
  }
  const status = exec('git', ['status', '--porcelain']);
  const branch = exec('git', ['branch', '--show-current'])?.trim();
  const problems = findProblems({
    projectId: env.EAS_PROJECT_ID,
    status,
    branch,
    ahead:
      branch === 'main'
        ? count(exec('git', ['rev-list', '--count', 'origin/main..main']))
        : undefined,
  });
  if (problems.length > 0) {
    for (const problem of problems) console.error(`${PREFIX} ${problem}`);
    console.error(`${PREFIX} eas build was not called`);
    return 1;
  }
  const eas = easCommand({
    platform,
    execPath,
    whereOutput: platform === 'win32' ? exec('where', ['eas.cmd']) : undefined,
  });
  if (eas === undefined) {
    console.error(
      `${PREFIX} eas was not found (where eas.cmd). Install the version in eas.json's cli.version with --min-release-age=7, as in docs/eas-build.md, step 1`,
    );
    return 1;
  }
  return launch(eas.command, [...eas.args, ...easBuildArgs(parsed.profile)]);
}

/**
 * @param {string | undefined} text
 * @returns {number | undefined}
 */
function count(text) {
  // Number ignores the newline git prints, and gives NaN for undefined
  const value = Number(text);
  return Number.isInteger(value) ? value : undefined;
}

/** @type {Exec} */
function exec(command, args) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return result.error || result.status !== 0 ? undefined : result.stdout;
}

/** @type {Launch} */
function launch(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) {
    console.error(`${PREFIX} Could not start eas (${result.error.message})`);
    return 1;
  }
  return result.status ?? 1;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  process.exitCode = runEasBuild({
    args: process.argv.slice(2),
    env: process.env,
    platform: process.platform,
    execPath: process.execPath,
    exec,
    launch,
  });
}
