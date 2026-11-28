import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// eas.json for EAS Build with internal distribution (Ad Hoc, docs/eas-build.md). Nothing goes to App
// Store Connect from this template, so there is no production profile and no submit section.
// Keys from https://docs.expo.dev/eas/json/
const ROOT = join(import.meta.dirname, '..', '..');

type Profile = {
  developmentClient?: boolean;
  distribution?: string;
  environment?: string;
  ios?: { simulator?: boolean };
  autoIncrement?: unknown;
};
type EasJson = {
  cli?: { version?: string; requireCommit?: boolean; appVersionSource?: string };
  build?: Record<string, Profile>;
  submit?: unknown;
};

const easJson = JSON.parse(readFileSync(join(ROOT, 'eas.json'), 'utf8')) as EasJson;
const packageJson = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

// The build scripts go through scripts/eas-build.mjs, which checks the git state and calls eas with fixed
// arguments
const EAS_BUILD = /&& node scripts\/eas-build\.mjs ([\w-]+)$/;

describe('eas.json', () => {
  // A range would let a newer EAS CLI run; pin one version that is at least 7 days old
  it('pins one EAS CLI version and requires a commit before a build', () => {
    expect(easJson.cli?.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(easJson.cli?.requireCommit).toBe(true);
  });

  // The build number is kept on the Expo servers, not in app.json. Without this key EAS CLI warns
  // and uses local. https://docs.expo.dev/build-reference/app-versions/
  it('keeps the app version on the EAS servers and has no other cli key', () => {
    expect(easJson.cli).toEqual({
      version: easJson.cli?.version,
      requireCommit: true,
      appVersionSource: 'remote',
    });
  });

  // autoIncrement is not used
  it('does not increment the build number in any profile', () => {
    for (const [name, profile] of Object.entries(easJson.build ?? {})) {
      expect(profile, name).not.toHaveProperty('autoIncrement');
      expect(profile.ios ?? {}, name).not.toHaveProperty('autoIncrement');
    }
  });

  it('has the development, preview and simulator profiles only, and no submit', () => {
    expect(Object.keys(easJson.build ?? {}).sort()).toEqual([
      'development',
      'preview',
      'simulator',
    ]);
    expect(easJson).not.toHaveProperty('submit');
  });

  it('makes a development build for internal distribution', () => {
    expect(easJson.build?.['development']).toEqual({
      developmentClient: true,
      distribution: 'internal',
      environment: 'development',
    });
  });

  it('makes a build that runs without Metro for internal distribution', () => {
    expect(easJson.build?.['preview']).toEqual({
      distribution: 'internal',
      environment: 'preview',
    });
  });

  it('makes an unsigned development build for the iOS Simulator', () => {
    expect(easJson.build?.['simulator']).toEqual({
      developmentClient: true,
      environment: 'development',
      ios: { simulator: true },
    });
  });
});

describe('EAS build scripts in package.json', () => {
  const profiles = Object.entries(packageJson.scripts).flatMap(([name, script]) => {
    const profile = EAS_BUILD.exec(script)?.[1];
    return profile === undefined ? [] : [[name, profile] as const];
  });

  it('has a script for each profile, in the form of build:ios:cloud', () => {
    expect(Object.fromEntries(profiles)).toEqual({
      'build:ios:cloud': 'development',
      'build:ios:preview': 'preview',
      'build:ios:simulator': 'simulator',
    });
  });

  it('builds each profile of eas.json with exactly one script', () => {
    expect(profiles.map(([, profile]) => profile).sort()).toEqual(
      Object.keys(easJson.build ?? {}).sort(),
    );
  });

  // A script that ends otherwise (`--auto-submit`, `eas submit`) is not matched by EAS_BUILD, so
  // every script that calls eas is checked too. Nothing is submitted
  it('calls eas only in the three build scripts, which never submit', () => {
    const easScripts = Object.entries(packageJson.scripts).filter(([, script]) =>
      /\beas\b/.test(script),
    );
    expect(easScripts.map(([name]) => name)).toEqual([
      'build:ios:cloud',
      'build:ios:preview',
      'build:ios:simulator',
    ]);
    for (const [name, script] of easScripts) {
      expect(script, name).not.toMatch(/submit|testflight/i);
    }
  });

  it('checks the eas capability with dev-env, then goes through eas-build.mjs', () => {
    for (const [name, profile] of profiles) {
      expect(packageJson.scripts[name], name).toBe(
        `node scripts/dev-env.mjs require eas && node scripts/eas-build.mjs ${profile}`,
      );
    }
  });

  // eas itself is called only by scripts/eas-build.mjs, with fixed arguments
  it('has no script that calls the eas command directly', () => {
    for (const [name, script] of Object.entries(packageJson.scripts)) {
      for (const command of script.split(/&&|\|\||[;|]/)) {
        expect(command.trim(), name).not.toMatch(/^((npx|bunx)\s+(--no-install\s+)?)?eas(-cli)?\b/);
      }
    }
  });
});
