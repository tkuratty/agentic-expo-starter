# agentic-expo-starter

English | [Japanese](README.ja.md)

A GitHub template for building an iOS app alone, cheaply, with Expo and AI agents (Claude Code). You get a minimal Expo app, a strict test and lint harness, and an agent workflow: Issue → implementer subagent → dev loop → adversarial review → PR → merge, with a human gate on the files that guard the process.

## What's inside

- **Minimal app**: Expo Router with one screen (`src/app/`) and one pure TypeScript module with tests (`src/domain/`). Development build, Continuous Native Generation (no `ios/` or `android/` in git).
- **Dev loop**: `npm run check` (TypeScript, ESLint, ast-grep, knip, Prettier, Vitest), `npm run bundle`, `npx --no-install mutator --since origin/main` (mutation testing), `npm run test:e2e` (Playwright on the web export).
- **Environment detection**: `scripts/dev-env.mjs` prints a `[dev-env]` line at the start of each Claude Code session saying what this machine can do, and stops scripts that cannot run here.
- **Agent workflow**: `CLAUDE.md` / `AGENTS.md` (rules), `.claude/skills/` (`issue-workflow`, `decide`, `mutator`, `mutation-test-loop`), `.claude/agents/` (`implementer`, `adversarial-reviewer`), narrow permissions in `.claude/settings.json`.
- **GitHub**: Issue and PR templates, a guard check for process files, CI that fits the free tier, Dependabot security updates only.
- **EAS**: gated build scripts for simulator and internal-distribution builds.
- **Decisions**: `docs/adr/` explains why each of the above is the way it is, with the options that were rejected.

## Getting started

1. On GitHub, click **Use this template** and create your repository.
2. Clone it and install:

   ```bash
   npm ci
   npm run check
   npm run env
   ```

3. Rename the app with `npm run init`. It asks for the app name, the slug (also the URL scheme), the bundle identifier (also the Android package) and the GitHub repository (`owner/name`), or takes them as `--name`, `--slug`, `--bundle-id` and `--repo`:

   ```bash
   npm run init -- --name "My App" --slug my-app --bundle-id com.yourname.myapp --repo yourname/my-app
   ```

   It checks every value before changing any file, refuses to run twice, and never signs in to EAS or GitHub. At the end it prints what is left for you (pushing, the labels below, `eas init` and `EAS_PROJECT_ID`). Commit the result before running `eas init`.
4. On GitHub:
   - Create the labels `in-progress`, `needs-decision`, `ready`, `human-approved` (plus `enhancement`, `bug`, `decision`, `chore` used by the Issue templates).
   - In the repository's security settings, enable Dependabot alerts and Dependabot security updates.
5. Start Claude Code in the repository (`claude`) and ask for a change. The agent drafts an Issue first and follows the `issue-workflow` skill.

## With a Mac or without

- **With a Mac** (Xcode installed): `npm run ios` builds and runs on the simulator; `npm run verify:ios` checks that the native project builds. No EAS quota is used.
- **Without a Mac** (Windows, Linux, cloud): write and test logic and screens anywhere (`npm run check`, `npm run test:e2e` on the web). For iOS, build in the cloud with EAS: `npm run build:ios:simulator` (no Apple Developer Program needed), or `npm run build:ios:cloud` / `build:ios:preview` for a registered iPhone (needs a membership). See `docs/eas-build.md`.
- Account steps are yours: install the EAS CLI on the machine that builds, run `eas login`, and create signing credentials. Agents never submit to App Store Connect or TestFlight.

## Free tiers

- **GitHub Actions**: private repositories on the Free plan get a monthly quota of minutes. Ordinary PRs therefore do not run CI; agents post their dev-loop results as a PR comment instead, and CI runs on main once a day and on PRs that change dependency or guard files (docs/adr/0006-ci-minutes.md). Public repositories get more free minutes.
- **EAS Build**: the free plan has a small monthly number of builds; check [expo.dev/pricing](https://expo.dev/pricing). JS-only changes do not need a new build: the installed development build loads JS from `npm start`.
- No paid GitHub features are needed. The guard check works with a label instead of branch protection.

## Claude Code CLI only, or desktop app / cloud

- **CLI only**: one session does everything: drafts Issues, hands work to `implementer`, runs the dev loop, asks `adversarial-reviewer`, opens and merges PRs. PRs that change guard files are reviewed in a second, fresh `claude` session, then you add `human-approved` and merge.
- **Desktop app or cloud sessions** (optional): a consultation session talks with you and queues agreed Issues (`ready`); it starts one development session at a time to work through them. See the last section of `.claude/skills/issue-workflow/SKILL.md`.

## License

MIT (see `LICENSE`). The `mutator` and `mutation-test-loop` skills come from @mizchi/mutator under the MIT license (see `THIRD_PARTY_NOTICES.md`).
