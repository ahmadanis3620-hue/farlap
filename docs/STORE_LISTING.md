# Store listing and form answers

Do not mention Strava or any other app in the listing. Both stores reject other
companies' names in listings.

## Text

**Name (30 characters at most):** Farlap: Run, Ride & Hike

**Short description (80 at most):** Free GPS tracker for runs, rides and hikes. No ads. No subscription.

**Full description:**

Farlap records your runs, rides, walks and hikes, and helps you see how far you
have come. Everything is free. There are no ads and nothing is locked.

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
| Ads | No |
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
screen, the permission prompt and the notification, turn the screen off, turn it back
on, and finish.

Farlap does **not** request background location, so that separate form does not apply.

### Data safety

| Data | Collected | Why | Optional |
| --- | --- | --- | --- |
| Precise location | Only in activities the person shares, and in a Safety link | App functions | Yes |
| Fitness information | Only in activities the person shares | App functions | Yes |
| Email address | Only with an account | Account management | Yes |
| Name, user ID, comments | Only with an account | App functions | Yes |

Nothing is shared with other companies. Nothing is used for ads. Data is encrypted
while being sent. People can ask for deletion. **If social features are off, answer
"No data collected".**

## Permissions we expect

`ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `FOREGROUND_SERVICE`,
`FOREGROUND_SERVICE_LOCATION`, `POST_NOTIFICATIONS`, `INTERNET`,
`ACCESS_NETWORK_STATE`, `VIBRATE`, and `WAKE_LOCK`. Anything else needs a reason.

## Pictures needed

- Icon, 512 x 512: `mobile/assets/icon.png`, reduced
- Feature graphic, 1024 x 500
- At least 4 phone screenshots, from the emulator test or a real phone
