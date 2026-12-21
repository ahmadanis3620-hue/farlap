# Farlap: plan from study to store

**Goal:** a free activity tracker, with no subscription and no ads, on Google
Play first and the Apple App Store second. It covers what people use Strava for,
with its own code, design, and names.

"Farlap" is a working name. It is set in `mobile/app.config.ts`, so it can change
until the first store upload. After that, the package ID is permanent.

## Phases

| # | Phase | Output | Done when |
| --- | --- | --- | --- |
| 1 | Study what the app does | [FEATURES.md](FEATURES.md), [CLEAN_ROOM.md](CLEAN_ROOM.md) | Every feature has a build, change, or skip decision |
| 2 | Core engine | `mobile/src/core` | Unit tests pass for distance, splits, records, load, matching, and GPX/TCX/FIT import |
| 3 | Recorder and storage | `mobile/src/recording`, `mobile/src/db` | A recording survives the app being killed |
| 4 | Screens | `mobile/src/app` | Every tab works with no account and no network |
| 5 | Social backend | `supabase/` | Access rules pass tests, including attempts to read other people's data |
| 6 | Store pages | `site/` | Privacy policy, terms, and account deletion pages exist |
| 7 | Checks | CI, REA scan of our own build | Types, lint, tests, and bundle all pass |
| 8 | Android build and device test | Signed `.aab` | One real outdoor run recorded with the screen off |
| 9 | Google Play | Closed test, then production | See [RELEASE.md](RELEASE.md) |
| 10 | Apple App Store | Same code, iOS build | See [RELEASE.md](RELEASE.md) |

## Technical choices

| Choice | Why |
| --- | --- |
| Expo SDK 58, React Native, TypeScript | One codebase for both stores. Expo's cloud can build for iPhone without a Mac. |
| Everything stored on the phone first (SQLite) | Recording, history, stats, and maps work with no account. It also keeps server costs near zero. |
| Accounts are optional | Only feed, crews, quests, and safety links need one. |
| MapLibre and OpenFreeMap | Free, no API key, commercial use allowed, offline downloads allowed within limits |
| Supabase for social features | Postgres with per-row access rules, and a free tier to start |

## What it costs to stay free

| Item | Cost |
| --- | --- |
| Google Play developer account | $25 once |
| Apple Developer Program | $99 a year |
| Maps | $0 (OpenFreeMap is donation-funded and has no uptime guarantee) |
| Social backend | Free tier at first, then a paid plan as usage grows |

## What only the owner can do

These need a person's identity, money, or signature:

1. Open the Google Play developer account and pass identity checks. This needs a real
   Android phone for about a minute. A borrowed one is fine.
2. Open the Apple Developer account.
3. Create the Supabase project and an Expo account.
4. Recruit at least 12 testers who stay opted in for 14 days in a row. Google
   requires this for personal accounts created after 13 November 2023.
5. Look up the name in the trademark register, and have the patent notes checked.

## Main risks

| Risk | What we do about it |
| --- | --- |
| Strava objects | Clean-room record, different names and design, no use of its API, patent design choices written down |
| Google rejects location use | Recording starts only when the user taps Start and shows a notification throughout. The disclosure screen appears before the permission prompt. |
| Phone makers kill background apps | Every point is saved as it arrives, unfinished recordings are recovered, and a battery-settings guide is included |
| Abuse in social features | Report and block, private by default, hidden start and end points |
