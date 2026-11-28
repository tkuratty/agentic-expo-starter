# Architecture Decision Records

One file per decision whose "why" someone will want later: policy, technology choice, scope. Record the **options considered and why each was rejected**, not only the chosen one.

## How to write one

1. Copy `template.md` to `NNNN-short-name.md`. Pick the number right before opening the PR: the next number after the largest one on main and in open PRs. Gaps are fine; if main gets the same number first, the later PR renumbers.
2. Fill in context, decision, options considered (with reasons for rejection) and consequences.
3. Add it to the index below.
4. Do not rewrite an accepted ADR. To change a decision, add a new ADR and set the old one's status to "Superseded by ADR-NNNN". For a partial change, set the old status to "Accepted (X superseded by ADR-NNNN)" and write "Partly replaces X of ADR-NNNN" in the new one.

Undecided questions go in an Issue with the `decision` template until they are decided.

## Index

| Number | Title | Status | Date |
|---|---|---|---|
| [0001](0001-record-decisions-with-adr.md) | Record decisions as ADRs | Accepted | 2026-11-28 |
| [0002](0002-dev-environments.md) | Detect what each environment can do, with or without a Mac | Accepted | 2026-11-28 |
| [0003](0003-test-and-lint-harness.md) | One tool per role in the test and lint harness | Accepted | 2026-11-28 |
| [0004](0004-issue-driven-development.md) | Issue-driven development with an implementer subagent and adversarial review | Accepted | 2026-11-28 |
| [0005](0005-human-gate-for-guard-files.md) | Guard files need a human gate; agent permissions stay narrow | Accepted | 2026-11-28 |
| [0006](0006-ci-minutes.md) | Ordinary PRs do not run CI; dev-loop results are posted instead | Accepted | 2026-11-28 |
| [0007](0007-dependency-safety.md) | Dependencies: delayed versions, security-only Dependabot, human-merged | Accepted | 2026-11-28 |
| [0008](0008-eas-builds.md) | iOS builds through EAS internal distribution; agents never submit | Accepted | 2026-11-28 |
