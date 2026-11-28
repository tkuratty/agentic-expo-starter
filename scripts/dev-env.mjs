#!/usr/bin/env node
// Detects the development environment (a Mac with or without Xcode, Windows, Linux, a Claude Code
// cloud session, CI) and tells which tasks can run here and what to do instead.
// Uses only Node's standard library: a SessionStart hook may call it before `npm ci`.
//
// Usage:
//   node scripts/dev-env.mjs                 print what this environment can do
//   node scripts/dev-env.mjs --json          the same, as JSON
//   node scripts/dev-env.mjs --hook          a short summary for a Claude Code SessionStart hook
//   node scripts/dev-env.mjs require <id>    exit 1, printing the alternative, when <id> cannot run here
//   node scripts/dev-env.mjs run-if <id> -- <command...>
//                                            run the command when <id> can run here; otherwise skip it
//                                            and succeed. The command starts without a shell, so on
//                                            Windows only .exe / .com commands and `npm` can start
//                                            (not npx or the .cmd files in node_modules/.bin)

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import process from 'node:process';

const isWindows = process.platform === 'win32';

/** Whether a package is installed in the project's node_modules (not NODE_PATH), without loading it */
function installed(pkg) {
  return existsSync(join(process.cwd(), 'node_modules', ...pkg.split('/'), 'package.json'));
}

function has(command) {
  const result = spawnSync(isWindows ? 'where' : 'which', [command], { stdio: 'ignore' });
  return result.status === 0;
}

function detectHost() {
  if (process.env.CLAUDE_CODE_REMOTE === 'true') return 'cloud';
  if (process.env.CI) return 'ci';
  if (process.platform === 'darwin') return 'mac';
  if (isWindows) return 'windows';
  return 'linux';
}

const COMMAND_LINE_TOOLS = '/Library/Developer/CommandLineTools';

// docs/eas-build.md step 1. No version number here: it lives in eas.json's cli.version
const EAS_INSTEAD =
  "Install EAS CLI at the version in eas.json's cli.version, with --min-release-age=7, and run eas login (docs/eas-build.md, step 1). Build with npm run build:ios:cloud, build:ios:preview or build:ios:simulator";

const MAC_IOS_INSTEAD =
  'Install Xcode from the App Store, open it once, accept the license and install the extra components. Select Xcode in Settings > Locations > Command Line Tools. Then check again with npm run env';

const NO_MAC_IOS_INSTEAD =
  'Local builds and the simulator need a Mac with Xcode. Without a Mac, build in the cloud with EAS Build: npm run build:ios:simulator for the iOS Simulator (no Apple Developer Program needed), and npm run build:ios:cloud or build:ios:preview for an iPhone through internal distribution once you are in the Apple Developer Program (the first iPhone build is docs/eas-build.md, step 5). With a development build on the iPhone, npm start develops the JS side';

/** Runs a command and returns its output, or undefined when it cannot start, fails or times out */
function output(command, args, timeout) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.error || result.status !== 0) return undefined;
  return result.stdout;
}

/**
 * Whether Xcode can build iOS on this Mac. A Mac with only the Command Line Tools also has
 * /usr/bin/xcodebuild, a shim that fails, so the developer directory from xcode-select tells them
 * apart first. Only runs on a Mac (the SessionStart hook runs every time).
 */
function detectXcode() {
  const developerDir = output('xcode-select', ['--print-path'], 2000)?.trim();
  if (!developerDir) {
    return {
      ok: false,
      why: 'neither Xcode nor the Command Line Tools found (xcode-select --print-path failed)',
    };
  }
  if (developerDir === COMMAND_LINE_TOOLS || developerDir.startsWith(`${COMMAND_LINE_TOOLS}/`)) {
    return {
      ok: false,
      why: `Xcode is not installed or not selected (only the Command Line Tools: ${developerDir})`,
    };
  }
  const version = output('xcodebuild', ['-version'], 5000);
  if (version === undefined) {
    return {
      ok: false,
      why: 'xcodebuild -version failed (the Xcode license or the extra components may still be pending)',
    };
  }
  return { ok: true, why: `Xcode found (${version.split('\n')[0]?.trim() || developerDir})` };
}

const HOST_LABELS = {
  mac: 'Mac',
  windows: 'Windows',
  linux: 'Linux',
  cloud: 'Claude Code cloud session (Linux)',
  ci: 'CI (GitHub Actions)',
};

export function detect() {
  const host = detectHost();
  const remote = host === 'cloud' || host === 'ci';
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const hasEas = has('eas');
  const androidSdk = Boolean(process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT);
  const hasNodeModules = existsSync(join(process.cwd(), 'node_modules'));
  // Only the package file is checked: asking Playwright where Chromium is means loading it, too
  // heavy for the SessionStart hook. Playwright reports a missing browser itself.
  const hasPlaywright = installed('@playwright/test');
  const hasSimilarity = has('similarity-ts');
  const xcode = host === 'mac' ? detectXcode() : undefined;

  /** @type {{ id: string, label: string, ok: boolean, why: string, instead?: string }[]} */
  const capabilities = [
    {
      id: 'node',
      label: 'Node.js 24 or later',
      ok: nodeMajor >= 24,
      why: `Node ${process.versions.node}`,
      instead: 'Switch to the version in .nvmrc (24). Mutation testing needs it',
    },
    {
      id: 'deps',
      label: 'Installed dependencies',
      ok: hasNodeModules,
      why: hasNodeModules ? 'node_modules found' : 'no node_modules',
      instead: 'Run npm ci',
    },
    {
      id: 'check',
      label: 'Typecheck, lint and tests (npm run check)',
      ok: nodeMajor >= 24 && hasNodeModules,
      why: 'runs on any OS',
      instead: 'Use Node 24 and run npm ci',
    },
    {
      id: 'ios-local-build',
      label: 'iOS local build and simulator (npm run ios)',
      ok: xcode?.ok ?? false,
      why: xcode?.why ?? 'needs a Mac with Xcode',
      instead: xcode ? MAC_IOS_INSTEAD : NO_MAC_IOS_INSTEAD,
    },
    {
      id: 'android-local-build',
      label: 'Android local build and emulator (npm run android)',
      ok: !remote && androidSdk,
      why: androidSdk ? 'Android SDK found' : 'needs the Android SDK (ANDROID_HOME)',
      instead: 'Install Android Studio and set ANDROID_HOME',
    },
    {
      id: 'device',
      label: 'Checking on a device or simulator',
      // Windows has no simulator, and an iPhone works only while it has a development build from
      // EAS Build's internal distribution. Listed as not possible so that the hook says why
      ok: host === 'mac' || host === 'linux',
      why:
        host === 'windows'
          ? 'no simulator; an iPhone works only with a development build installed (internal distribution profiles expire after 12 months)'
          : remote
            ? 'no screen and no device here'
            : 'local machine',
      instead:
        host === 'windows'
          ? 'With a development build on the iPhone, try the JS side with npm start (build it with npm run build:ios:cloud once you are in the Apple Developer Program; the first build is docs/eas-build.md, step 5). Test the logic, and list what to check on the device in the report'
          : 'Test the logic, and check the screens on a local machine. List what to check in the report',
    },
    {
      id: 'web',
      label: 'Checking the screens in a browser (npm run test:e2e)',
      ok: hasNodeModules && hasPlaywright,
      why: !hasNodeModules
        ? 'no node_modules'
        : hasPlaywright
          ? 'Playwright found (whether Chromium is installed shows only at launch)'
          : 'Playwright (@playwright/test) is not in node_modules',
      instead:
        'Install Playwright (@playwright/test) with npm ci and the browser with npx --no-install playwright install chromium. Otherwise run npm run web on a local machine and open it in a browser',
    },
    {
      id: 'eas',
      label: 'EAS Build (build iOS in the cloud)',
      // The build scripts are started only from a local session logged in to Expo
      ok: !remote && hasEas,
      why: remote
        ? 'not from a cloud session or CI (only from a local session logged in to Expo)'
        : hasEas
          ? 'EAS CLI found (log in to Expo with eas login before building)'
          : 'EAS CLI is not installed (building also needs eas login)',
      instead: remote ? `On a local machine: ${EAS_INSTEAD}` : EAS_INSTEAD,
    },
    {
      id: 'similarity',
      label: 'Duplicate code detection (similarity-ts)',
      ok: hasSimilarity,
      why: hasSimilarity ? 'similarity-ts found' : 'similarity-ts is not installed',
      instead: 'Install it with cargo install similarity-ts (needs Rust). Skipped where missing',
    },
  ];

  return { host, hostLabel: HOST_LABELS[host], capabilities };
}

function find(env, id) {
  const cap = env.capabilities.find((c) => c.id === id);
  if (!cap) {
    console.error(`Unknown task: ${id} (${env.capabilities.map((c) => c.id).join(', ')})`);
    process.exit(2);
  }
  return cap;
}

function printTable(env) {
  console.log(`Environment: ${env.hostLabel}\n`);
  for (const cap of env.capabilities) {
    console.log(`${cap.ok ? '[yes]' : '[no] '} ${cap.label}  - ${cap.why}`);
    if (!cap.ok && cap.instead) console.log(`      -> ${cap.instead}`);
  }
}

function printHook(env) {
  const ok = env.capabilities.filter((c) => c.ok).map((c) => c.id);
  const ng = env.capabilities.filter((c) => !c.ok);
  const lines = [
    `[dev-env] environment: ${env.hostLabel}`,
    `[dev-env] can do: ${ok.join(', ') || 'nothing'}`,
    ...ng.map((c) => `[dev-env] cannot: ${c.id} (${c.why}) -> ${c.instead ?? ''}`),
    '[dev-env] Do not try what cannot run here: take the alternative, or report it as something to check on a local machine. Details: npm run env',
  ];
  console.log(lines.join('\n'));
}

/** npm's JS entry. Under npm run it is npm_execpath (not another package manager's) */
function npmCli() {
  const execpath = process.env.npm_execpath;
  if (execpath && basename(execpath) === 'npm-cli.js') return execpath;
  return join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
}

const [, , command, arg] = process.argv;
const env = detect();

if (command === '--json') {
  console.log(JSON.stringify(env, null, 2));
} else if (command === '--hook') {
  printHook(env);
} else if (command === 'require') {
  const cap = find(env, arg);
  if (!cap.ok) {
    console.error(`[dev-env] Cannot run here: ${cap.label} (${env.hostLabel}: ${cap.why})`);
    if (cap.instead) console.error(`[dev-env] Instead: ${cap.instead}`);
    process.exit(1);
  }
} else if (command === 'run-if') {
  const cap = find(env, arg);
  const separator = process.argv.indexOf('--');
  const [bin, ...args] = separator === -1 ? [] : process.argv.slice(separator + 1);
  if (!bin) {
    console.error('[dev-env] Usage: run-if <id> -- <command...>');
    process.exit(2);
  }
  if (!cap.ok) {
    console.error(`[dev-env] Skipped: ${cap.label} (${cap.why})`);
    if (cap.instead) console.error(`[dev-env] To run it: ${cap.instead}`);
    process.exit(0);
  }
  // No shell: shell: true with an argument array joins the arguments unescaped and prints DEP0190.
  // npm is a .cmd on Windows, which does not start without a shell, so run npm's JS with node
  const result =
    isWindows && bin === 'npm'
      ? spawnSync(process.execPath, [npmCli(), ...args], { stdio: 'inherit' })
      : spawnSync(bin, args, { stdio: 'inherit' });
  if (result.error) {
    console.error(`[dev-env] Could not start: ${bin} (${result.error.message})`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
} else {
  printTable(env);
}
