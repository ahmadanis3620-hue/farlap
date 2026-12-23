# Farlap launch plan: the stores, getting people, and earning money

Written on 21 December 2026. Store rules change often, so check each step against the
linked pages when you get to it. [RELEASE.md](RELEASE.md) has the exact upload steps, and
[STORE_LISTING.md](STORE_LISTING.md) has the texts and form answers.

**Where things stand:** the app records, saves, and shows activities on a real iPhone
(installed with Sideloadly) and on an Android emulator. Nothing is in a store yet. The
social features stay off until a server exists.

## The order, in short

| When | What | Who |
| --- | --- | --- |
| Week 1 | Open both developer accounts, pick a contact email, start finding testers | You |
| Week 1 | Make the signed store builds, screenshots, and the Play video | Claude |
| Weeks 2 to 3 | Closed test on Android (12 people, 14 days). TestFlight on iPhone | You and testers |
| Weeks 2 to 4 | Apple Health and Health Connect | Claude |
| Weeks 4 to 5 | Apply for production on Google Play, submit to the App Store | You |
| Months 2 to 3 | Marketing push, first reviews, fixes from feedback | You, with Claude for fixes |
| Month 3 on | Social features (needs the server), share pictures of activities | Both |
| Month 4 on | Money: a Supporter purchase first, ads in an update once people use it weekly | Both |

Android goes first because Google's 14-day test is the slowest step. The iPhone launch
can follow a week or two later, ideally with Apple Health ready.

## 1. Before anything else (week 1)

- [ ] **Trademark:** search "Farlap" in the [USPTO search](https://tmsearch.uspto.gov). A
      lawyer's check of the privacy and terms pages is worth it before money comes in.
- [ ] **Contact email:** both stores need a support address, and the website pages
      still show `[contact email]`. A separate address, such as one at
      ahmaddataguru.com, keeps your personal one out of the listing.
- [ ] **Personal or business account:** a personal Play account is the quickest
      start, but it must pass the 12-tester rule. A business (organization) account
      needs a free D-U-N-S number, which can take weeks, and some guides say it skips
      the tester rule. A business also helps later: once the app earns money, both
      stores show the developer's address in the EU, and a business address keeps
      your home address private. Suggestion: start personal now, and set up a business
      before ads or purchases go in.
- [ ] **Buy the Apple Developer Program ($99 a year) now, not at the end.** It gives
      TestFlight (test builds last 90 days instead of 7, and strangers can install
      them from a link), it is needed for Apple Health, and the App Store needs it anyway.

## 2. Google Play (weeks 1 to 5)

1. **Account:** $25 once, identity check, and a one-minute check on a real Android
   phone with the Play Console app. A borrowed phone is fine.
2. **The build:** new apps must target Android 16 (API level 36) since 31 August 2026.
   Farlap already does. Google raises this every August.
3. **Forms under App content.** Farlap needs these beyond the usual ones (privacy
   policy, Data safety, ads: no, content rating, target audience 13 and older):
   - **Health apps declaration**, as an *Activity and fitness* app. Every app files
     it, also in testing.
   - **Foreground service declaration** for the location type, with a link to a short
     video (an unlisted YouTube video is preferred) that shows: tap Start, the
     notification appears, the route records, tap Finish. Claude can record this from
     the Android emulator.
   - **Precise location declaration:** say that a route needs exact positions, and
     that approximate location cannot draw one.
   - Farlap does not ask for background location, so that form is not needed.
4. **Closed test:** at least 12 testers opted in for 14 days in a row, and still opted
   in on the day you apply. Recruit 15 to 20, because people drop out. Ask them to
   really use it: guides report that tests with installs but no use get turned down.
   See section 5 for where to find them.
5. **Apply for production.** Google asks how the test went and what changed. Then
   release to 20% of people first and raise it once nothing breaks.

## 3. Apple App Store (weeks 1 to 5)

1. **Account:** $99 a year. As an individual, your own name shows as the seller.
2. **Builds:** the current build is unsigned, for Sideloadly. The store needs signed
   builds. Claude will set them up once the account exists, either with Expo's
   build service (see RELEASE.md) or in GitHub Actions. No Mac is needed either way.
3. **TestFlight:** up to 100 internal testers at once, and up to 10,000 external
   testers through a public link after a short beta review. This replaces Sideloadly
   for you and gives iPhone testers an easy way in.
4. **App Store Connect:** privacy labels (with no server and no ads, Farlap collects
   nothing that leaves the phone), the age rating questions, and 6.9-inch screenshots
   (`mobile/scripts/store_images.mjs` makes them). In the review notes, explain that
   location runs in the background only during a recording the person started, and
   that only "While Using" permission is asked for.
5. **Submit for review.** First reviews usually take a day or two. A rejection comes
   with reasons, and most are fixed with a note or a small change.

## 4. Apple Health and Health Connect

Your idea, and a good one. It is something iPhone users expect more than something
unique: most trackers have it, so leaving it out would cost us on iPhone. The import
part stands out, though, because it lets Apple Watch owners use Farlap without a
separate watch app.

What it would do:
- **Send Farlap workouts to Apple Health**, with the route, distance, and energy, so
  they count in the Fitness app and the Activity rings, and other apps can see them.
- **Bring workouts in from Apple Health**: runs and rides recorded on an Apple Watch,
  or in other apps, appear in the Journal with their route and heart rate. For people
  with a watch, this is the big one.
- **Add heart rate from the watch** to an activity recorded with the phone.
- **Android:** the same with Health Connect, which Samsung Health, Fitbit, and others
  use.

Rules that come with it:
- Apple does not allow Health data for ads or marketing, or to be sold. Google's Health
  Connect has the same kind of rule, plus its own form and review. This matches the
  plan already: health and location data never go near ads.
- Each kind of data is a separate yes or no for the person, and the app must keep
  working when they say no.

Testing: developer forum reports suggest that a free Apple account, which is what
Sideloadly uses, cannot use Apple Health, and Apple's own table did not settle it.
The simulator test in GitHub Actions can check the code, and the paid account with
TestFlight is the sure way to try it on your phone. Another reason to buy that early.

Suggested timing: build it during the Android test (weeks 2 to 4), so the iPhone launch
can say "Works with Apple Health".

## 5. Testers and first users: Reddit and other places

**Read each sub's rules before posting.** They change, and the moderators remove
posts that break them. Say plainly that you made the app, ask for feedback rather than
downloads, answer every comment, and do not post the same text to many subs on the
same day, because Reddit's spam filter catches that.

### For testers (now)

| Where | Good for | Notes |
| --- | --- | --- |
| r/AndroidAppTesters | The 12 Android testers | Made for closed testing requests. Swapping is common: you test theirs, they test yours |
| r/TestersCommunity | The 12 Android testers | Run by the company behind a tester app, so expect some advertising |
| r/TestMyApp | Testers on both phones | For finding app testers on any platform |
| r/alphaandbetausers | Early users who like trying new things | Beta tests and early access |
| r/TestFlight | iPhone testers | Needs the paid Apple account for a public TestFlight link |
| r/betatests | Testers on both phones | Smaller |
| r/SideProject | Feedback from other makers | Open to people sharing what they built |

Two things make this easier:
- **The browser version** at ahmaddataguru.com/farlap/app needs no install. It is the
  easiest link for a first look, before anyone joins a test.
- **A feedback form** (a free Google Form) gets more answers than "comment below". Ask
  three things: what did you record, what went wrong, what is missing.

### For launch day (after it is in the stores)

- **App discovery subs** such as r/androidapps and r/iosapps. Check their rules for
  developers first. Many only allow it in a weekly thread or with a flair.
- **Sport subs** such as r/running, r/beginnerrunning, r/C25K, r/cycling, r/bicycling,
  r/hiking, r/trailrunning, and r/walking. Be careful here: r/running does not allow
  self-promotion at all, and most of the others limit it. Write to the moderators
  first and ask if a post is welcome. Taking part in discussions as yourself, and
  mentioning the app when someone asks for a free tracker, works better than an ad.
- **Privacy subs** such as r/privacy and r/degoogle like an app that keeps data on the
  phone, but they strongly prefer open source. Expect that question.

### A post that works

> I made a free run and ride tracker, and I'd like honest feedback.
> No subscription and no account. Your activities stay on your phone, and the start and
> end of a route are hidden if you ever share one. It's in testing: Android testers
> join here [link], or try it in the browser first [link].
> What would make you switch to it, and what's missing?

## 6. Marketing after launch

**The store page matters most**, because most installs come from store search.
- Title: "Farlap: Run & Ride Tracker" fits Apple's 30 characters. Apple's keyword field
  (100 characters) could hold: run tracker, gps, cycling, hike, walk, pace, splits,
  free, private, no account.
- Never put another app's name in the title, description, or keywords. Both stores
  forbid it.
- The first two screenshots carry the message: "Free. No account. No subscription."
  and the hidden home circle.

**What sets Farlap apart:** everything free, no account needed, data on the phone, a
full export (GPX) at any time, and home kept hidden when sharing. Say those, with proof.

**Where to go:**
- **AlternativeTo:** people look up "alternatives to" the big trackers there, and
  listing Farlap is allowed.
- **Product Hunt:** one launch day. Prepare pictures and a short video, and launch on
  a weekday.
- **Hacker News "Show HN":** good for the privacy story. Expect hard questions.
- **The website:** short articles that answer real searches, such as "free running
  app without a subscription" or "how to hide your home on running apps".
- **Short videos** (YouTube Shorts, TikTok, Reels): 20 seconds showing a run being
  recorded and the hidden home circle on the shared map.
- **Local running and cycling clubs:** offer it for free, and later the Crew features
  for the club.
- **Reviews:** ask for one inside the app after the third saved activity, using the
  stores' own review prompt. Claude can add this.
- **Share pictures:** a picture of an activity (map, numbers, a small Farlap mark) that
  people post to their stories is the best free advertising a tracker has. Claude can
  build it.

**On naming the competition:** in your own posts, "a free alternative to paid
trackers" is safe. Naming a specific company is common and usually fine when it is
factual, but leave their logo and screenshots out, keep it out of the store listing,
and ask the lawyer if unsure.

**What to measure:** the Play Console and App Store Connect show installs, how many
people keep the app, and crashes, without any tracking code in the app. That keeps the
privacy promise.

## 7. Earning money

The promise that matters is "everything free, and your data is never sold". Ads may
come later, but the app never promises there will be none (see [PLAN.md](PLAN.md),
"Earning money", for the ad rules).

In the order that costs users the least:

1. **A "Support Farlap" purchase** (month 4 on). A one-time tip, or a yearly
   supporter option with small extras such as app icons or colour themes. Nothing that
   works today gets locked. It needs no tracking. Both stores require their own
   payment system for this. Apple's Small Business Program and Google's fee for the
   first $1 million a year both take 15%. Usually only a small share of people pay,
   but it costs nothing to offer.
2. **Ads in an update** once people use the app every week. One banner at the bottom
   of the Journal and the activity pages. Never during or right after a recording,
   never full-screen. Ads pay by volume. As a rough illustration only: 5,000 weekly
   users who each see 10 banners a week, at $0.50 per 1,000 views, make about $25 a
   week. So ads matter only with many users, and they should never come at the cost of
   ratings.
3. **Gear links.** Farlap already tracks how far each pair of shoes has gone. When a
   pair passes its distance, a "find new running shoes" link with an affiliate code
   earns a small share of sales. It needs no tracking, the stores allow links for
   physical goods, and the link must say it earns a commission.
4. **Sponsored Quests** (later, with the social features): a local race or shop pays
   for a challenge that people join on purpose.

**Never:** selling data, using health or location data for ads, or locking a feature
after it was free.

**Paperwork for money:** tax forms with both stores and with AdMob (a W-9 if you are a
US taxpayer), a bank account, Apple's Paid Apps Agreement in App Store Connect, and a
payments profile in Play Console. For ads, an `app-ads.txt` file at the root of
ahmaddataguru.com, and the changes to the privacy forms listed in PLAN.md.

## 8. Costs

| Item | Cost |
| --- | --- |
| Google Play account | $25 once |
| Apple Developer Program | $99 a year |
| Server for the social features (Supabase) | Free at first, then about $25 a month once real people use it |
| Sending sign-in emails | Free tiers cover the start |
| Builds (GitHub Actions, private repo) | 2,000 free minutes a month. Mac minutes count 10 times, so an iPhone build uses about 200 |
| Maps | Free (OpenFreeMap) |
| Lawyer, business setup | Varies by state and lawyer |

If the free build minutes run out: Expo's build service has its own free monthly
builds, or the repo can be made public (public repos build for free, but anyone could
read the code).

## 9. What Claude can do next

Done by 23 December 2026:
- The Play foreground service video: the Android workflow films it on the emulator
  after each test (artifact `play-foreground-service-video`). The first run with it
  stopped before the emulator because the free build minutes ran out, so the video
  is made on the next Android run.
- Store screenshots and the Play banner, in `docs/store` (`store_images.mjs`).
- Apple Health on iPhone and Health Connect on Android.
- The rating prompt after the third recording, a "Send feedback" page, and share
  pictures of an activity.
- The two privacy items in RELEASE.md.

Waiting for build minutes (the 1st of the month, or a public repo):
- Run the Android workflow by hand for the emulator test and the video.
- Run the iPhone workflow to check Apple Health and the share picture on the
  simulator. The last run found two test mistakes, now fixed; its summary now lists
  any extra check that failed.

Still to do, once the accounts exist:
- Signed store builds for both stores, and the forms in STORE_LISTING.md.
- Try Health Connect on a real Android phone in the closed test, and Apple Health on
  the signed iPhone build.

## Sources checked on 21 December 2026

- [Google Play: testing requirements for new personal accounts](https://support.google.com/googleplay/android-developer/answer/14151465)
- [Google Play: target API level requirements](https://support.google.com/googleplay/android-developer/answer/11926878)
- [Google Play: Health apps declaration](https://support.google.com/googleplay/android-developer/answer/14738291)
- [Google Play: foreground service requirements](https://support.google.com/googleplay/android-developer/answer/13392821)
- [Google Play: location permissions](https://support.google.com/googleplay/android-developer/answer/9799150)
- [Apple: supported capabilities by membership](https://developer.apple.com/help/account/reference/supported-capabilities-ios/)
- [Apple developer forums on HealthKit with a free team](https://developer.apple.com/forums/thread/129806)
- [r/running FAQ on self-promotion](https://lr.sudovanilla.org/r/running/wiki/faq)
