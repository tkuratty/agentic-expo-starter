# ADR-0005: Guard files need a human gate; agent permissions stay narrow

- Status: Accepted
- Date: 2026-11-28

## Context

Some files decide what agents may do without asking (`.claude/settings.json`), what runs at session start (`scripts/dev-env.mjs`), and what CI checks (`.github/workflows/`, the guard scripts). If an agent could change and merge them alone, it could widen its own permissions or switch checks off.

## Decision

- These **guard files** are listed once, in `GUARD_FILES` in `scripts/guard-check.mjs`.
- A PR that changes a guard file is reviewed in a fresh session, must pass CI, and is merged only after the user adds the `human-approved` label and says "merge". Agents never add the label.
- A guard check workflow runs on every PR with main's definition. It fails while guard files changed without the label, removes the label on every push, and checks the `Closes #` link and that the `Reviewed commit:` SHA in the PR body is the PR HEAD.
- `.claude/settings.json` allows without a prompt only exact commands: the read-only uses of `scripts/dev-env.mjs`, the dev-loop `npm run` scripts, and `npx --no-install mutator --since origin/main`. No prefix (`:*`) rules, no broad `Bash(*)`.

## Options considered

| Option | Summary | Result | Reason |
|---|---|---|---|
| Label plus a check, no branch protection | As above | Chosen | Works on the free plan; the label resets on every push |
| Branch protection with required reviews | GitHub settings | Rejected | Needs a second reviewer account, or a paid plan for private repositories |
| Trust the agent | No gate | Rejected | One bad change can remove every other safeguard |
| Prefix permission rules | For example `Bash(npx --no-install vitest:*)` | Rejected | Extra arguments can run arbitrary code without a prompt |

## Consequences

Without branch protection, a failing check does not disable the merge button; agents must honour it. A direct push to main bypasses the check. Exact-match permissions mean more prompts for unusual commands.
