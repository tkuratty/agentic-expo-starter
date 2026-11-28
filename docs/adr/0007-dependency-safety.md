# ADR-0007: Dependencies: delayed versions, security-only Dependabot, human-merged

- Status: Accepted
- Date: 2026-11-28

## Context

A hijacked package version can run code at install time or ship malware into the app. Hijacked versions are usually found and pulled within hours to days. Agents add and update dependencies on their own.

## Decision

- `.npmrc` sets `min-release-age=7`: `npm install` does not pick versions published in the last 7 days.
- Install with `npm ci` normally; use `npm install` or `npx --no-install expo install` only to add or update a dependency.
- Install scripts stay enabled. Packages allowed to run them are listed by name in `allowScripts` in `package.json`; the reviewer checks any change to that list.
- Dependabot opens security updates only (version updates are off). Agents never merge Dependabot PRs: they review the diff, and the user merges after a build check.
- Third-party skills (`.claude/skills/mutator`, `.claude/skills/mutation-test-loop`, from @mizchi/mutator; see `THIRD_PARTY_NOTICES.md`) are updated only with the user's "merge" after the user reads the diff.
- Auto-update of the official plugin marketplace is off in `.claude/settings.json`.
- The reviewer rates an unjustified new dependency or an unexplained install script as major.

## Options considered

| Option | Summary | Result | Reason |
|---|---|---|---|
| Delay, review and human merge | As above | Chosen | Cheap, and avoids most hijack windows |
| Dependabot version updates | Regular update PRs | Rejected | Many PRs, each a supply-chain risk, little benefit for a small app |
| `ignore-scripts=true` | Block all install scripts | Rejected | Breaks tools that need them, such as ast-grep's binary |
| No policy | Always install the latest | Rejected | Exposed to freshly hijacked versions |

## Consequences

An urgent fix newer than 7 days needs a temporary `min-release-age-exclude[]` entry. Security updates wait for the user.
