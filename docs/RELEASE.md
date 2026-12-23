# Getting Farlap into the stores

Work through this in order. Steps marked **You** need your identity, money, or
signature. Everything else can be done from the code.

## 1. Before the first upload

- [x] Name: the owner confirmed "Farlap" on 21 December 2026. No app with that name
      turned up on Google Play or in the App Store that day.
- [ ] **You:** Look up "Farlap" in the [USPTO trademark search](https://tmsearch.uspto.gov)
      before the first upload. The name is in `mobile/app.config.ts` and
      `mobile/src/config/brand.ts`.
- [ ] **You:** Ask a lawyer to check [CLEAN_ROOM.md](CLEAN_ROOM.md) (patents) and the
      pages in `site/` (privacy and terms).
- [ ] **You:** Record one real outdoor activity of 30 minutes or more with the screen
      off, and compare the distance with a known route. The owner has an iPhone, so ask
      one of the 12 Android testers to do the same on Android before release.
- [ ] The app ID `com.ahmaddataguru.farlap` is **permanent** after the first upload.

## 2. Turn on the social features (optional)

The app works without this. The People tab says that social features are not
available until it is done. Follow [supabase/README.md](../supabase/README.md), then
set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_KEY` for the build and in
`site/config.js`.

Launching without social features is a sensible first step. Google asks for less
(no moderation, no account deletion page), and nobody has to watch for abuse.

Fix these before turning it on. A privacy review found them, and they are not done yet:
- [x] On a new phone, many shared activities from a second place 300 to 500 m from
      home could make `centreFromLines()` in `core/privacy.ts` pick a wrong middle, so
      home got a second circle. It now finds every circle in the old lines first, each
      with one size. In tests with a busier place close by, it finds the old middle
      in 293 of 300 homes, where it used to in 21.
- [x] When reports hid a post, its author could show it again at once with Stop sharing
      and sharing again. Hidden posts now stay hidden by activity, with their reports.
- [ ] `site/config.js` still has `YOUR_CONTACT_EMAIL`, so the pages show [contact email].

## 3. Google Play

- [ ] **You:** Open a [Play Console](https://play.google.com/console/signup) account
      ($25 once) and pass the identity check. New personal accounts must also prove
      they have a real Android phone, using the Play Console app. It takes about a
      minute, needs Android 10 or later, and a borrowed phone is fine.
- [ ] **You:** Create a free [Expo](https://expo.dev/signup) account, then run this in
      `mobile/`:

      npx eas-cli@latest login
      npx eas-cli@latest init
      npx eas-cli@latest build --platform android --profile production

      The first build creates the signing key. Expo stores it. Download a backup with
      `npx eas-cli@latest credentials`.
- [ ] Check our own build with REA (see below).
- [ ] **You:** Create the app in Play Console and upload the `.aab` to **Internal
      testing** by hand. Google requires the first upload to be manual.
- [ ] Fill in the listing and forms from [STORE_LISTING.md](STORE_LISTING.md), including
      the Health Connect permissions and their reasons.
- [ ] Check Health Connect on a real Android phone in the closed test: turn on **Save my
      recordings** in Settings, Your data, Health Connect, record a short walk, and find
      it in Health Connect. Then tap **Bring in workouts** with a workout from a watch app.
      On Android 13 and older, Health Connect is an app from Google Play.
- [ ] **You:** Start a **closed test** with at least 12 people who stay opted in for
      14 days in a row. Personal accounts opened after 13 November 2023 cannot skip
      this. Ask them to really use the app, because Google looks at activity.
- [ ] **You:** Apply for production access, then release.

## 4. Apple App Store

- [ ] **You:** Join the [Apple Developer Program](https://developer.apple.com/programs/)
      ($99 a year).
- [ ] `npx eas-cli@latest build --platform ios --profile production` builds in the
      cloud. No Mac is needed.
- [ ] `npx eas-cli@latest submit --platform ios` sends it to TestFlight.
- [ ] Test the signed build on a real iPhone through TestFlight. The unsigned build
      already ran on the owner's iPhone (installed with Sideloadly) in December 2026.
- [ ] Check Apple Health on the signed build: turn on **Save my recordings** in Settings,
      Your data, Apple Health, record a short walk, and find it in the Health app. Then tap
      **Bring in workouts** with a Watch workout in Health.
- [ ] In the review notes, say where Apple Health is: Settings, Your data, Apple Health.
      Apple rejects HealthKit apps whose Health features are hard to find.
- [ ] Fill in the App Store listing and submit for review.

## Checking our own build with REA

REA is used on Farlap's own file only. It needs Java and
[JADX](https://github.com/skylot/jadx).

    npx rea-agents setup
    npx rea-agents@latest --help

Confirm these four things:

1. The permission list matches the one in [STORE_LISTING.md](STORE_LISTING.md).
2. Only the main screen is open to other apps (exported).
3. The signing certificate is yours.
4. No secret keys are inside. The Supabase *publishable* key is expected. A
   *service role* key must never appear.

## After launch

- Keep the target Android version current. Google raises the minimum every August.
- Answer abuse reports quickly. [supabase/README.md](../supabase/README.md) shows how.
