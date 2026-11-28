# ADR-0008: iOS builds through EAS internal distribution; agents never submit

- Status: Accepted
- Date: 2026-11-28

## Context

Without a Mac, iOS builds must happen in the cloud. EAS Build has a free monthly quota. Some EAS operations touch accounts, signing credentials or App Store Connect, where an agent's mistake is costly or hard to undo.

## Decision

- Device builds use EAS Build internal distribution (registered devices only; needs an Apple Developer Program membership). Simulator builds need no membership.
- The user does everything account-related: `eas login`, Apple sign-in, signing credentials, device registration, and the first build that creates credentials.
- Agents call EAS only through `npm run build:ios:simulator`, `build:ios:cloud` and `build:ios:preview`. These go through `scripts/eas-build.mjs`, which checks preconditions and passes fixed arguments. Each call needs a permission prompt, and before each one the agent says how many builds were used this month.
- Agents never run `eas submit`, `eas build --auto-submit` or TestFlight upload commands, in any form.
- CI does not use EAS (no `EXPO_TOKEN` secret).
- With a Mac, local builds (`npm run ios`, `npm run verify:ios`) use no quota and come first.

## Options considered

| Option | Summary | Result | Reason |
|---|---|---|---|
| EAS internal distribution through a gated script | As above | Chosen | Works without a Mac; the script limits what an agent can trigger |
| Agents call `eas` directly | Any arguments | Rejected | Could change credentials or submit to the store |
| EAS builds from CI | `EXPO_TOKEN` as a secret | Rejected | A stored token widens what a compromised workflow can do, and spends quota automatically |
| TestFlight for device testing | Upload to App Store Connect | Rejected as the default | Registers the app on App Store Connect; that is the user's call |

## Consequences

Native changes cost a build from the free quota; JS-only changes reuse the installed development build. Agents do not wait for builds; results are read on expo.dev.
