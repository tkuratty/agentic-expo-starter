# ADR-0002: Detect what each environment can do, with or without a Mac

- Status: Accepted
- Date: 2026-11-28

## Context

Work happens on a Mac, on Windows or Linux without a Mac, and in cloud sessions or CI. Agents waste time (and sometimes free-tier quota) trying things the machine cannot do, such as an iOS build without Xcode.

## Decision

- `scripts/dev-env.mjs` detects the environment and the available tools, and lists which kinds of work are possible (`npm run env`).
- A Claude Code SessionStart hook prints the result as a `[dev-env]` line, so agents know before they start.
- Environment-dependent npm scripts first run `dev-env.mjs require <work>` and stop with the alternative when the work is not possible. Optional tools run through `dev-env.mjs run-if <work> -- <command>`.
- Two paths are kept working: **with a Mac**, local builds and the simulator (`npm run ios`, `npm run verify:ios`); **without a Mac**, EAS cloud builds (ADR-0008). Logic lives in `src/domain`, so most work can be done and tested anywhere.
- Scripts are written in Node, not bash; line endings are LF (`.gitattributes`); the Node version is pinned (`.nvmrc`).

## Options considered

| Option | Summary | Result | Reason |
|---|---|---|---|
| Detect and print at session start | Script plus hook | Chosen | Agents see the limits up front; scripts enforce them |
| Document the limits only | A table in the README | Rejected | Agents do not reliably re-read it; nothing stops a wrong command |
| Require a Mac | Mac-only development | Rejected | Excludes developers without a Mac, a main audience |

## Consequences

Each new kind of work needs an entry in the script. Device checks cannot be automated in the cloud; they go under "Please check on a device" in the PR.
