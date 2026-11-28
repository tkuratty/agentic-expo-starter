# ADR-0006: Ordinary PRs do not run CI; dev-loop results are posted instead

- Status: Accepted
- Date: 2026-11-28

## Context

Agents open many PRs. Running the full CI on each one uses up the GitHub Actions free minutes of a private repository within days.

## Decision

- `ci.yml` runs on PRs only when they change guard files or dependency files (`package.json`, `package-lock.json`, `.nvmrc`, `.npmrc`), once a day on main, and when started by hand.
- For every PR, the implementer and the reviewer both run the dev loop, and the main agent posts the commands, results and commit SHA as a PR comment. That comment is a merge condition.
- The guard check (ADR-0005) runs on every PR; it is short.
- Before starting an Issue, check the latest main run; if it failed, fix that first.
- While the free quota is used up, merge nothing; local results do not replace a required check.
- Merge main into the PR right before merging (guard-file PRs only on conflict), then redo the dev loop and the review.

## Options considered

| Option | Summary | Result | Reason |
|---|---|---|---|
| Local results on PRs, daily CI on main | As above | Chosen | Stays within the free tier; main is still checked daily |
| Full CI on every PR | The default | Rejected | Uses the free minutes too quickly |
| Only `check` and `bundle` on PRs | Lighter CI | Rejected | Still too many minutes at agent pace |
| Local results also replace CI when the quota is out | Never wait | Rejected | Guard-file PRs would merge with no automated check |

## Consequences

A broken main can go unnoticed for up to a day. Results in comments rely on honest reporting; the reviewer runs the loop independently to reduce that risk. Public repositories have more free minutes, so a public fork may choose to run CI on every PR instead (record that as a new ADR).
