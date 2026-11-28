# ADR-0003: One tool per role in the test and lint harness

- Status: Accepted
- Date: 2026-11-28

## Context

Agents write most of the code. Checks must catch their mistakes mechanically, run on Linux, and not report the same problem twice from two tools.

## Decision

- Roles: TypeScript (strict) for types; ESLint (eslint-config-expo, typescript-eslint strictTypeChecked) for bug patterns and import rules; ast-grep for project-specific structure, with rule tests; knip for unused code and dependencies; Prettier for formatting; Vitest for behaviour; Playwright Test on the web export for screen flows; mutator (@mizchi/mutator) for test quality. similarity-ts runs only where installed.
- The dev loop is `npm run check`, `npm run bundle`, `npx --no-install mutator --since origin/main`, and `npm run test:e2e` when screens change.
- `src/domain` holds pure TypeScript and is mutator's critical region: every mutant is detected or accepted with a reason.
- Tools are called as `npx --no-install <tool>`, which fails instead of fetching a same-named package from the registry.
- Repeated mistakes become rules (ESLint or ast-grep), tests first.

## Options considered

| Option | Summary | Result | Reason |
|---|---|---|---|
| One tool per role, with mutation testing | As above | Chosen | Clear ownership; mutation testing shows whether tests really check behaviour |
| Coverage thresholds instead of mutation testing | Line coverage gate | Rejected | Agents easily write tests that run code without asserting on it |
| ESLint for everything | Custom ESLint rules for structure too | Rejected | Structural rules are shorter and easier to test in ast-grep |
| Plain `npx <tool>` | Default npx behaviour | Rejected | A missing tool would download and run an unknown package |

## Consequences

The dev loop takes a few minutes; diff-only mutation testing keeps it bounded. Native behaviour is not covered and stays a device check.
