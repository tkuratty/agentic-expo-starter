# ADR-0004: Issue-driven development with an implementer subagent and adversarial review

- Status: Accepted
- Date: 2026-11-28

## Context

A solo developer works with AI agents that are fast but widen scope, trust their own reports, and forget between sessions. The process must work in a single Claude Code CLI session, without extra apps.

## Decision

- Every change starts from an Issue with acceptance criteria and "Out of scope". The PR says `Closes #<number>`.
- The main agent investigates and plans. The `implementer` subagent writes tests first, implements and runs the dev loop. The `adversarial-reviewer` subagent assumes the change is wrong, runs the dev loop itself, and returns pass or fail for a specific commit SHA. Merging needs a pass for the PR HEAD; any later commit needs another review.
- The main agent may write directly only Markdown docs, the bodies of skill and agent definitions (not frontmatter), and Issue / PR templates. Everything else goes through `implementer`.
- Feature and bug Issues list 2-3 bug kinds to prevent. The reviewer injects such bugs into a copy of the repository and reports whether tests catch them.
- Spec and policy questions go to the user with options and a recommendation (`decide` skill).
- The flow works in one CLI session. Splitting it into a consultation session and development sessions (desktop app or cloud) is optional.

## Options considered

| Option | Summary | Result | Reason |
|---|---|---|---|
| Issue, implementer, adversarial review | As above | Chosen | Separates writing from checking; the Issue fixes the scope |
| One agent does everything | No subagents | Rejected | The context that wrote the code tends to approve it |
| Human review of every PR | The user reads each diff | Rejected | Too slow for one person; kept only for guard files (ADR-0005) |
| Require desktop or cloud sessions | A consultation session dispatches work | Rejected as the default | Not everyone uses them; kept as an option |

## Consequences

Each change costs a review round, and the 3rd fail on an Issue stops and asks the user. Subagents run with the definitions loaded at session start, so PRs that change their frontmatter are reviewed in a fresh session.
