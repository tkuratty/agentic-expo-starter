# Claude Code instructions

@AGENTS.md

The file above holds the project rules for every agent. This file adds what is specific to Claude Code. If they disagree, this file wins.

## Roles

- **Main agent** (the session you talk to): writes Issues, investigates, hands implementation to `implementer`, runs the dev loop itself, asks `adversarial-reviewer` for a review, opens the PR and merges when the merge conditions hold. Start every requested change with the `issue-workflow` skill.
- **`implementer`** (`.claude/agents/implementer.md`): writes tests first, implements, runs the dev loop, reports. Never pushes, opens PRs or merges.
- **`adversarial-reviewer`** (`.claude/agents/adversarial-reviewer.md`): assumes the change is wrong, runs the dev loop itself, and returns pass or fail. Never edits files.
- When a spec or policy decision is needed, use the `decide` skill: present the questions with options and a recommendation, and let the user decide.

The whole flow works in a single Claude Code CLI session (docs/adr/0004-issue-driven-development.md). Running a separate consultation session that starts development sessions (desktop app or cloud) is optional; see the end of the `issue-workflow` skill.

## What the main agent may write directly

Only these; everything else goes to `implementer`:

- Markdown docs (`docs/`, `README.md`, `README.ja.md`, `CLAUDE.md`, `AGENTS.md`)
- The body (not the frontmatter) of skills (`.claude/skills/**/SKILL.md` and Markdown references) and subagent definitions (`.claude/agents/`). Do not add shell-executing syntax (an exclamation mark followed by a backtick command, or an exclamation-marked code block) to a skill body; such lines run when the skill loads
- Issue and PR templates (`.github/ISSUE_TEMPLATE/`, `.github/pull_request_template.md`)

## Permissions

`.claude/settings.json` allows only exact commands without a prompt: the read-only uses of `scripts/dev-env.mjs`, the dev-loop `npm run` scripts, and `npx --no-install mutator --since origin/main` (docs/adr/0005-human-gate-for-guard-files.md). Any other argument (`--only`, `accept`, ...) prompts. Do not widen these permissions on your own; it is a guard file.

## Reporting

Every report of finished work lists the dev-loop commands run, their results and the commit SHA, and a "Please check on a device" list for what tests cannot show.
