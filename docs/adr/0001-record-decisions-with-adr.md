# ADR-0001: Record decisions as ADRs

- Status: Accepted
- Date: 2026-11-28

## Context

AI agents start each session without memory. When they cannot find why something is the way it is, they "fix" it back or ask the user again. A solo developer forgets too.

## Decision

- Record decisions whose "why" someone will want later (policy, technology, scope) in `docs/adr/`, one file each, from `template.md`.
- Every ADR lists the options considered and why each was rejected.
- Accepted ADRs are not rewritten; a new ADR supersedes them fully or partly.
- Open questions live in `decision` Issues until decided.

## Options considered

| Option | Summary | Result | Reason |
|---|---|---|---|
| ADRs in the repository | Markdown files next to the code | Chosen | Agents read them like any file; they are reviewed in PRs |
| Issue comments only | Decide in Issues, no files | Rejected | Hard to find later; agents must search GitHub |
| One running design document | A single file edited in place | Rejected | Loses the history and the rejected options |

## Consequences

Agents and reviewers can check changes against ADRs. The cost is writing one per real decision; trivial choices do not need one.
