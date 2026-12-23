# Store listing and form answers

Do not mention Strava or any other app in the listing. Both stores reject other
companies' names in listings.

## Text

**Name (30 characters at most):** Farlap: Run, Ride & Hike

**Short description (80 at most):** Free GPS tracker for runs, rides and hikes. No subscription.

**Full description:**

Farlap records your runs, rides, walks and hikes, and helps you see how far you
have come. Everything is free. There is no subscription and nothing is locked.

RECORD
• GPS route, distance, pace, speed and climb for 12 sports
• Keeps recording with the screen off
• Auto-pause, laps and spoken updates
• Finds your recording again if the phone closes the app

LOOK BACK
• Splits, elevation and pace charts
• A training calendar, weekly goals and streaks
• Your best times from 400 m to the marathon
• Form, an estimate of how your training is building up
• Shoe and bike mileage, with a reminder to replace them

EXPLORE
• Plan routes on the map and follow them
• Save Stretches, your favourite pieces of road or trail, and compare your times
• A personal map of everywhere you have been

YOUR DATA IS YOURS
• Works without an account and without a connection
• Bring in GPX, TCX and FIT files, and take everything out again at any time
• Activities stay on your phone unless you choose to share them
• The start and end of shared routes are hidden to protect your home

Farlap's training numbers are estimates and are not medical advice.

*(Add this only when the social features are on:)* Follow friends, send Cheers, join
Crews, take on Quests, and share a Safety link so family can follow you live.

## Google Play forms

| Form | Answer |
| --- | --- |
| App access | All features work without a login. If social is on, give a test account. |
| Ads | No, for the first release. Change this before an update that adds ads (see PLAN.md, Earning money). |
| Content rating | Fitness app. If social is on, answer yes to user interaction and to sharing location. |
| Target audience | 13 and over |
| Health apps | Activity and fitness |
| Data deletion | In the app: Settings, Account, Delete account. Web: `https://ahmaddataguru.com/farlap/delete-account.html` |
| Privacy policy | `https://ahmaddataguru.com/farlap/privacy.html` |

### Foreground service (location)

> The person taps Start to record a run, ride or hike. Farlap then uses a location
> foreground service so the route keeps recording while the screen is off or another
> app is open. A notification is visible the whole time. The service stops as soon as
> the person finishes or deletes the recording. Without it, the route and distance
> would have gaps.

Google also asks for a short video: open the app, tap Start, show the explanation
screen, the permission prompt and the recording, go to the home screen, open the
notification, go back to the app by tapping it, and finish. The Android workflow
films exactly that on its emulator after each test (artifact
`play-foreground-service-video`). A checked copy is in
`docs/store/play/play-foreground-service.mp4`: upload it to YouTube as unlisted, and
paste the link into the form.

Farlap does **not** request background location, so that separate form does not apply.

### Health Connect

Google reviews every Health Connect permission, and the Play Console asks why each is
needed. Farlap asks for these, and only reads or saves while someone is using it:

| Permission | Why |
| --- | --- |
| `READ_EXERCISE` | "Bring in workouts" adds the person's runs, walks, rides and other workouts from their watch to their training history in Farlap. |
| `READ_DISTANCE` | The distance of those workouts, which Health Connect keeps apart from the workout. |
| `READ_HEART_RATE` | Heart rate during those workouts, for the effort and load figures. |
| `READ_HEALTH_DATA_HISTORY` | The first time, older workouts too, so the history is complete. |
| `WRITE_EXERCISE`, `WRITE_EXERCISE_ROUTE`, `WRITE_DISTANCE` | "Save my recordings" saves each activity recorded in Farlap, with its route and distance, so other fitness apps the person allows can see it. |

- The privacy policy covers Health Connect, and the link on Health Connect's permission
  screen opens it (see `withHealthPrivacy` in `mobile/app.config.ts`).
- Where it is: Settings, Your data, Health Connect. Also on the Import screen.
- Data from Health Connect stays on the phone, is never used for ads, and is never sold
  or shared. Workouts that come in are private.

### Data safety

Checked against [Google's definitions](https://support.google.com/googleplay/android-developer/answer/10787469)
on 21 December 2026. "Collect" means sending data off the phone, also when it goes
straight to another company's server. The form must match `site/privacy.html`.

**Social features off (the first release)**

| Google's data type | Answer | Why |
| --- | --- | --- |
| Location: Precise location | Collected. Purpose: app functionality. Not optional. | To draw a map, the app asks OpenFreeMap for the pieces around the person. A zoomed-in piece covers less than 3 square km, which Google calls precise. |
| Everything else | Not collected | It stays on the phone. |

"Processed ephemerally" may only be chosen if OpenFreeMap keeps these requests in memory
and does not log them. **You:** check its current privacy text before choosing it. Do not
answer "No data collected".

**Social features on**, add:

| Google's data type | What it is in Farlap |
| --- | --- |
| Location: Precise location | Also routes of shared activities, and the Safety link |
| Location: Approximate location | Only if IP addresses are ever used to work out a place. Farlap does not do that. |
| Health and fitness: Fitness info | Distance, time and climb of shared activities |
| Personal info: Email address | Signing in |
| Personal info: Name | The name on the profile |
| Personal info: User IDs | The handle and account number |
| App activity: Other user-generated content | Titles, notes, bio, comments, Crew and Quest texts |
| App activity: App interactions | Cheers, follows, joins, blocks and reports |
| Device or other IDs | Sign-in records hold an IP address and the kind of device. Check whether Google counts these here. |

All of these are optional, because the account is optional. Purpose: app functionality and
account management. Nothing is used for ads. If ads are added later, these answers change (see PLAN.md). Data is encrypted while being sent. People can
ask for deletion in the app and at `delete-account.html`.

### App Store privacy answers

Use the same facts. Social off: Location, Precise Location, used for App Functionality, not
linked to the person, not used for tracking. Social on: also Email Address, Name, User ID,
Fitness, Other User Content and Product Interaction, all linked to the person, none used for
tracking.

## Permissions we expect

`ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `FOREGROUND_SERVICE`,
`FOREGROUND_SERVICE_LOCATION`, `POST_NOTIFICATIONS`, `INTERNET`,
`ACCESS_NETWORK_STATE`, `VIBRATE`, and `WAKE_LOCK`, plus the Health Connect ones
below. Anything else needs a reason.

## Pictures needed

- Icon, 512 x 512: `mobile/assets/icon.png`, reduced
- Feature graphic, 1024 x 500: `docs/store/play/feature-graphic.png`
- Phone screenshots: 8 in `docs/store/play` (1080 x 1920) and 8 in `docs/store/apple`
  (1320 x 2868, the 6.9-inch size Apple asks for). The first two say "Free. No account.
  No subscription." and show the start and end hidden.
- Made from the browser version with sample activities in two London parks:
  `node mobile/scripts/store_images.mjs <address of the browser version> <folder>`.
  Make them again after the screens change. It takes about two minutes.
