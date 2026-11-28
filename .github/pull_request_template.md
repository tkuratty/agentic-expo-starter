## Issue

Closes #

## Changes

-

## Checks

- [ ] `npm run check` and `npm run bundle` pass
- [ ] `npx --no-install mutator --since origin/main` leaves no surviving mutants (or they are accepted with a reason)
- [ ] `npm run test:e2e` passes (when screens changed)
- [ ] The implementer's and the reviewer's dev-loop results (commands, results, commit SHA) are posted as a PR comment (ordinary PRs do not run CI)
- [ ] Passed the adversarial review (`adversarial-reviewer`). Reviewed commit: `<SHA>` (must be the PR HEAD). Findings and fixes:
- [ ] Any decision made is recorded as an ADR (with options and why they were rejected)
- [ ] Acceptance criteria that tests can check are tests

## What was verified

- Bug kinds to prevent (from the review report: caught / unverified, with the reason; "none" if the Issue lists none):
- Untested assumptions (especially device behaviour) and how to check them:

## Please check on a device

What needs a device or simulator ("none" if nothing). When native-related files change (`package.json`, `package-lock.json`, `app.json`, `app.config.*`, `plugins/**`, `eas.json`, `.nvmrc`), ask for a native build check (`npm run verify:ios` on a Mac, or an EAS simulator build without one).

-
