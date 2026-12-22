# Farlap: plan from study to store

**Goal:** a free activity tracker, with no subscription and nothing locked, on
Google Play first and the Apple App Store second. It covers what people use Strava
for, with its own code, design, and names. Later it may earn money from ads (see
"Earning money" below), so nothing in the app or listing promises that there will
never be ads.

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

## Earning money

The owner wants to market Farlap as a free app and may add ads for income. The order
that loses least:

1. **Launch without ads.** An app with few users earns almost nothing from ads, and
   the first reviews decide how the stores rank it. A first version without an ad
   library also has fewer data answers for the store reviewers to check.
2. **Add ads in an update** once people use it every week. Google AdMob works on
   Android and iPhone. Banners earn little per view, so income grows with the number
   of people, not with the number of ads.
3. **Rules for the ads**, so they do not cost users or ratings:
   - Never on the recording, finish, or Safety link screens, and never a full-screen ad
     during or right after a recording. People look at those screens while moving.
   - A banner at the bottom of the Journal and activity pages is enough to start.
   - Location, routes, heart rate, and notes are never given to the ad library.
   - Personalised ads only with consent. Europe and the UK need Google's consent form,
     and iPhones need Apple's tracking question. Without consent, show plain ads.
4. **What changes with ads:** the Google Play "Contains ads" answer and the
   Data safety form (device IDs used for advertising), the `AD_ID` permission (and the
   check in `.github/workflows/android.yml` that refuses it), the App Store privacy
   labels, `privacy.html`, and an `app-ads.txt` file at the root of
   ahmaddataguru.com.
5. **Money and paperwork:** AdMob pays once earnings pass its payment threshold and the
   tax form is filled in. In the EU, an app that earns money makes its developer a
   "trader", and both stores then show the developer's address, phone number, and
   email address there. A business address keeps a home address private.
6. **Another option** that needs no tracking: an optional "Support Farlap" payment in
   the app. Both stores take a share, and it can live next to ads.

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
