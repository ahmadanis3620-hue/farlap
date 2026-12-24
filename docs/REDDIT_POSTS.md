# Reddit posts for Farlap

Ready to copy. Post them yourself, from your own account. The rules of the "Post now"
subreddits were read on 23 December 2026, and each post follows them; the notes under
each heading say what the rules ask. Rules change, so glance at them again before
posting, and pick a flair if the subreddit asks for one.

A few habits that keep posts up:
- Post one or two a day, not all at once. The same text in many places on one day
  looks like spam to Reddit's filters, so each post below is worded differently.
- Answer every comment, especially the critical ones.
- Accounts with no history are often filtered. Comment in a few threads first.
- Replace anything in [square brackets] before posting.

Links used below:
- Browser version, no install: https://ahmaddataguru.com/farlap/app
- Sign-up for the phone apps: https://ahmaddataguru.com/farlap/notify.html
- About page: https://ahmaddataguru.com/farlap

Each post links to the sign-up with its own `?from=` tag. Every sign-up email shows
that tag, the phone the person picked, and what they would use Farlap for. So you can
see which posts bring people, and whether iPhone or Android should go first. A
sign-up from the website itself shows `direct`.

---

## Post now

Post these once the sign-up page is live. One or two a day, not all at once.

### r/SideProject

Rules: none of its own beyond Reddit's. It is for sharing side projects and getting
feedback, which is what this post does.

**Title:** I built a free run and ride tracker. The stores cost money, so sign-ups decide whether iPhone or Android gets it first

**Text:**

Hi all. I've been building Farlap, a GPS tracker for runs, rides, walks and hikes.
It's free: no subscription, no account, nothing behind a paywall. Your activities stay
on your phone unless you choose to share one.

The iPhone and Android apps are built and in testing. Getting into the stores costs
money and time (Apple charges $99 a year; Google wants 12 testers for 14 days), so
before I pay for either, I'd like to know people would actually use it.

- Try it now in your browser, no install: https://ahmaddataguru.com/farlap/app
- If you'd use it on your phone, leave your email and pick your phone:
  https://ahmaddataguru.com/farlap/notify.html?from=sideproject
  Whichever phone gets more sign-ups goes first. You get one email when it's out.

What it does:
- Records 12 sports, with auto-pause, laps, and spoken pace every km or mile
- Guided run-walk workouts and free training plans, from your first run to a half marathon
- Splits, pace and elevation charts, best efforts, goals, shoe mileage
- Imports GPX, TCX and FIT files, and exports everything
- Share a picture of a run, with your start and end left out

Honest feedback welcome. What would make you switch from the app you use now?

### r/alphaandbetausers

Rules: none of its own beyond Reddit's. It is for recruiting early users, and posts
there start with the platform in brackets, as this title does.

**Title:** [iOS/Android/Web] Farlap, a free GPS tracker for runs, rides and hikes. Looking for early users

**Text:**

I'm a solo developer looking for early users for Farlap.

- Free, with no subscription and nothing locked
- No account needed. Your activities are saved on your phone
- Guided workouts that tell you each step out loud, and free training plans
- Works with Apple Health on iPhone and Health Connect on Android

Two ways to help:
1. Try the browser version, no install: https://ahmaddataguru.com/farlap/app
2. Join the list for the phone app and tell me which phone you have:
   https://ahmaddataguru.com/farlap/notify.html?from=alphabeta
   The list decides whether iPhone or Android comes first, and the first people on it
   get asked to test before the launch.

What feels clunky or missing compared with what you use now?

### r/TestMyApp

Rules: no spam (such as advertising in other people's comments) and no soliciting:
"a place to test apps, not peddle your junk". A free app asking for testers fits.

**Title:** Test my free run tracker in your phone's browser: 5 minutes, no install

**Text:**

I'm the developer of Farlap, a free GPS tracker with no account and no subscription.
A quick test that helps me a lot:

1. Open https://ahmaddataguru.com/farlap/app on your phone and allow location.
2. Pick Walk, press Start, and walk for about 5 minutes. Keep the screen on: the
   browser version stops when the screen locks. The phone apps keep going.
3. Finish, then look at the map, the splits, and the Journal.
4. Tell me what was confusing, what looked wrong, and your phone and browser.

If you'd like the phone app, the sign-up is here and asks which phone you have:
https://ahmaddataguru.com/farlap/notify.html?from=testmyapp

Happy to test your app in return. Leave the link.

### r/reactnative

Rule 1 bans self-promotion, but allows a write-up that links to your project if the
write-up itself is not an advert. So this post is the lessons learned, with a link to
the code and no sign-up link. If you are unsure, message the moderators first: the
rule invites that.

**Title:** I built a GPS activity tracker with Expo for iOS, Android and the web. What was harder than I expected

**Text:**

Farlap records runs, rides and hikes, works without an account, and keeps everything
on the phone in SQLite. One codebase, Expo SDK 58, Expo Router, MapLibre for maps.
A few things that took longer than I thought:

- **Background GPS.** Location updates go through a background task, and every point
  is saved the moment it arrives, so a recording survives the phone killing the app.
  Pause, Lap and Finish go through one queue, and a GPS restart that gets no answer
  gives up after 10 seconds, so it can't hold them up for long.
- **The web build.** The same app runs in the browser, but a browser stops recording
  when the screen locks, so the page says it's a test drive, not a run tracker.
- **Accessibility.** A card that's a button, with another button inside it, hides the
  inner one from VoiceOver. My "Start this run" button was unreachable until the
  iPhone tests caught it.
- **Testing on GitHub's Macs.** Maestro on the iOS simulator works, but on a busy
  runner a link can reach the app 46 seconds late, and the odd tap seemed never to
  arrive. Logging which screen opens, and when JavaScript was busy, was what
  finally told the app's bugs apart from the simulator's.

The code is public: https://github.com/ahmadanis3620-hue/farlap
It also runs in the browser: https://ahmaddataguru.com/farlap/app

Happy to go into detail on any of it.

### r/webdev (Saturdays only)

Rules: your own project only on a Saturday, with the Showoff Saturday flair; no
commercial promotion ("think project, not product"); focus on the technical side.
Rule 8 also removes posts written by an AI, and this draft was written by Claude, so
**rewrite it in your own words** before posting, or skip this one.

**Title:** [Showoff Saturday] A free GPS run tracker that runs in the browser and keeps every activity on your device

**Text:**

Farlap is a run, ride and hike tracker. The browser version is the same React Native
code as the phone apps, built for the web with Expo. There's no account: activities
are stored in the browser's own storage, and maps come from OpenFreeMap.

Try it: https://ahmaddataguru.com/farlap/app

What I'd like feedback on: does it feel like a web page or like an app, and what
breaks on your browser? The code is public: https://github.com/ahmadanis3620-hue/farlap

### r/InternetIsBeautiful

**Skip for now.** Rule 11 turns away accounts whose recent activity is mostly about
their own site (it asks that 90% is not), which will be true after this week's posts.
Rule 2 also removes sites that do much the same as well-known ones, and run trackers
are common. Try it later, when your account has plenty of other activity, with only
the browser link.

**Title:** A free run and ride tracker that works right in your phone's browser, with no account and nothing uploaded

**Link:** https://ahmaddataguru.com/farlap/app

---

## Post when the Google Play closed test is set up

Google needs 12 testers who stay in the test for 14 days in a row. Make the test in
Play Console first, then fill in the links.

### r/AndroidAppTesters

**Title:** [Test for test] Farlap, a free GPS run and ride tracker. Need testers for 14 days, I'll test yours back

**Text:**

I'm a solo developer going through Google's 12 testers for 14 days step.

Farlap records runs, rides, walks, and hikes. It's free, with no account and no
subscription.

To join:
1. Join this Google Group with your Play Store account: [Google Group link]
2. Open [Play test link] and tap "Become a tester"
3. Install it and keep it installed for 14 days

Please record at least one short walk, because Google checks that testers use the
app. Comment with your test link, and I'll install yours and use it for the full 14
days too.

### r/TestersCommunity

**Title:** Farlap (GPS activity tracker) needs closed testers. Happy to swap

**Text:**

Looking for testers for Farlap, a free tracker for runs, rides, and hikes. No account
needed.

- Google Group: [Google Group link]
- Test link: [Play test link]

Please stay opted in for 14 days and record one activity, even a 5 minute walk. Drop
your link below and I'll test yours back. Bugs and ideas are very welcome.

---

## Post when TestFlight is set up (after the $99 Apple account)

### r/TestFlight

**Title:** [iOS] Farlap: a free GPS tracker for runs, rides, and hikes. Public TestFlight

**Text:**

Farlap is a free activity tracker: no subscription, no account, and your activities
stay on your iPhone.

TestFlight link: [TestFlight public link]

What would help most:
- Record one real walk, run, or ride with the screen locked, then check that the
  distance looks right
- Tell me your iPhone model and iOS version if anything goes wrong

It asks for location only "While Using", and records in the background only during an
activity you started. Feedback through TestFlight or in the comments, both are great.

---

## Post on launch day (when it is in the stores)

### r/androidapps and r/iosapps

These usually want developers to say so, often with a flair such as "Dev". Check the
rules first. Some only allow it in a weekly thread.

**Title:** [Dev] Farlap: a free run and ride tracker with no subscription and no account

**Text:**

I made Farlap because I wanted a GPS tracker where the basics are not behind a
subscription.

- Records 12 sports with the screen off, with auto-pause, laps, and spoken updates
- Splits, pace and elevation charts, personal records, weekly goals, shoe mileage
- Plan a route on the map and follow it, with an alert when you go off it
- Your activities stay on your phone. No account needed
- Import GPX, TCX, and FIT, and export everything whenever you want

[Google Play link] · [App Store link]

I'm the only developer, so tell me what to fix first.

### Running subs: r/beginnerrunning and r/C25K

Most sport subs do not allow self-promotion. Do not post there without asking. Send
the moderators this message first (on the subreddit, choose "Message the mods"):

**Subject:** Is a post asking for feedback on a free running app OK?

**Text:**

Hi, I'm a solo developer who made a free running tracker (no subscription, no
account). I'd like to ask beginners here what they find hard about tracking runs.
Would one post be OK, or is there a thread you'd prefer I use? Happy to do it however
you like, or not at all.

If they say yes, for r/C25K:

**Title:** Beginners: what do you need from a running app? (I make a free one)

**Text:**

I'm building Farlap, a free running tracker with no account and no subscription. It
has a free 8-week "Start running" plan: run-walk intervals that it tells you out loud,
up to 30 minutes without stopping. It keeps recording with the screen off. What would
make it more useful to you, and what annoys you about the app you use now?

Try it if you like: https://ahmaddataguru.com/farlap/app
The phone app sign-up: https://ahmaddataguru.com/farlap/notify.html?from=c25k
