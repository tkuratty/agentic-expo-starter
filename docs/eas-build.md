# Building for iOS with EAS Build

iPhone builds (a development build, and a build that runs without Metro) come from EAS Build's
**internal distribution** (Ad Hoc: only registered devices can install them). A build for the iOS
Simulator needs no signing at all. Nothing in this template submits to App Store Connect or
TestFlight.

## With a Mac, or without one

| | With a Mac (Xcode installed) | Without a Mac (Windows, Linux) |
|---|---|---|
| Simulator | `npm run ios` (local build), `npm run verify:ios` (build check) | `npm run build:ios:simulator` (cloud build). Running it needs a Mac or a paid cloud simulator |
| iPhone | `npm run build:ios:cloud` / `build:ios:preview`, or a local build from Xcode | `npm run build:ios:cloud` / `build:ios:preview` |
| JS changes | `npm start`, with the development build on the device | the same |

`npm run env` shows what the current machine can do (`scripts/dev-env.mjs`).

## What only you do (not the agent)

Anything tied to an account is done by the person who owns it:

- Joining the Apple Developer Program (needed for iPhone builds, not for simulator builds)
- Creating an Expo account and `eas login`
- `eas device:create` (registering an iPhone)
- `eas credentials`, and the first iPhone build that creates the signing credentials (step 5)
- Installing EAS CLI

Agents may call only `npm run build:ios:cloud`, `build:ios:preview` and `build:ios:simulator`,
after a permission prompt. They never run `eas submit`, `eas build --auto-submit` or anything that
uploads to App Store Connect or TestFlight.

## The build scripts

`npm run build:ios:*` runs `scripts/eas-build.mjs`, which checks that:

- `EAS_PROJECT_ID` is set
- the working tree is clean
- on `main`, local `main` is not ahead of `origin/main`

and then calls `eas build --platform ios --profile <profile> --non-interactive --freeze-credentials
--no-wait`. It never makes or changes the signing credentials and returns as soon as the build is
queued. Follow the build on expo.dev.

| Script | Profile (`eas.json`) | What it builds |
|---|---|---|
| `npm run build:ios:cloud` | `development` | development build for registered iPhones |
| `npm run build:ios:preview` | `preview` | build that runs without Metro, for registered iPhones |
| `npm run build:ios:simulator` | `simulator` | development build for the iOS Simulator |

## Steps

### 1. Install EAS CLI (once, on the machine that starts builds)

Install the version in `eas.json`'s `cli.version`, and skip versions published in the last 7 days
(the project `.npmrc` is not read for global installs):

```sh
npm install --global eas-cli@<cli.version> --min-release-age=7
```

Check with `eas --version`. To update it, change `cli.version` in `eas.json` in a PR.

### 2. Log in and set the project ID

```sh
eas login
eas init
```

`eas init` writes the project ID (and `owner`) into `app.json`. Do not commit that: the ID is tied to
your account. Copy the ID into the environment variable `EAS_PROJECT_ID`, then undo the change with
`git checkout -- app.json`. `app.config.ts` adds the ID to the config only when the variable is set.

- Set `EAS_PROJECT_ID` on your machine (then reopen the terminal and the app that runs the agent),
  and in the project's EAS environment variables for the `development` and `preview` environments
  (`eas env:set` or the Expo website), so the build servers see it too.
- Never paste the ID into issues, PRs or commits.
- In the Expo project settings, consider turning off "Unauthenticated access to internal builds",
  so that a build URL alone cannot install your app.

### 3. A simulator build (no Apple Developer Program needed)

```sh
npm run build:ios:simulator
```

This checks that the native code builds in the cloud, without a Mac.

### 4. Register an iPhone (after joining the Apple Developer Program)

```sh
eas device:create
```

Choose "Website", open the URL on the iPhone and install the profile.

### 5. The first iPhone build

The scripts use `--freeze-credentials`, so the first build, which creates the distribution
certificate and the provisioning profile, is started by you directly:

```sh
eas build --platform ios --profile development
```

After that, use `npm run build:ios:cloud` and `npm run build:ios:preview`. Adding a device, or a
provisioning profile that expired, may need new credentials: run `eas build` directly again.

Install the build from the Install QR code on its build page. On iOS 16 and later, turn on Developer
Mode (Settings > Privacy & Security > Developer Mode, then restart).

### 6. Connect a development build to your machine

Put the computer and the iPhone on the same Wi-Fi, run `npm start`, and open the app on the iPhone.
The QR code in the `npm start` terminal only connects the installed app; it does not reinstall it.
After a new build, install it from the build page first.

## Things to know

- **Free tier**: EAS Build has a monthly number of free builds. When it runs out, no new builds until
  next month. Check the current numbers at [expo.dev/pricing](https://expo.dev/pricing) and count
  your builds before starting one.
- **Rebuild only for native changes**: JS changes reach a development build through `npm start`.
  Rebuild after adding or updating native dependencies or changing `app.json` / `app.config.ts`.
- **`eas build` may rewrite local files** (`app.json`, for example). If it asks to commit them for
  you, answer No, undo the change and look at what it wanted to change.
- **Do not share `.ipa` files or build URLs**: the signing certificate and provisioning profile
  carry your Apple team's name, which is your real name on an individual membership.
- **Provisioning profiles expire after 12 months.** Rebuild, or re-sign with `eas build:resign`.
