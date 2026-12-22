# Trying Farlap on a phone

There are two ways. The browser version takes a minute and shows every screen. The
installed app is the one to test recording with, because browsers stop when the screen
turns off.

## Any phone, in the browser

1. Open `https://ahmaddataguru.com/farlap/app/` in Safari or Chrome. Not in a private
   window: those cannot store the activities.
2. On an iPhone, tap **Share**, then **Add to Home Screen**. It then opens like an app.
3. Keep the page open and the screen on while recording.

Use it to look around, not to keep your history. Safari can delete a site's stored data
after about a week without a visit.

## Android

1. On the phone, sign in to GitHub in the browser. The repo is private, so the page
   says "404" if you are signed out.
2. Open `https://github.com/ahmadanis3620-hue/farlap/releases/tag/test-build`.
3. Tap **farlap-test.apk**, then open the download.
4. If the phone says it cannot install apps from this source, tap **Settings**, turn
   on **Allow from this source**, and go back.
5. Play Protect may say it does not know the app. That is normal for an app that is
   not in the store. Choose **Install anyway**, or **More details** first.

Newer test builds install over the old one and keep your activities.

## iPhone

You can test for free with an ordinary Apple Account. The app works for 7 days, then
you install it again the same way. Your activities stay as long as you do not delete
the app.

You need a Windows PC or Mac and a cable.

1. On the PC, open `https://github.com/ahmadanis3620-hue/farlap/releases/tag/test-build`
   and download **farlap-iphone.ipa**.
2. Install [Sideloadly](https://sideloadly.io). It signs the app with your Apple
   Account and copies it to the phone. On Windows, it also needs iTunes and iCloud from
   Apple's website, not the Microsoft Store versions.
3. Connect the iPhone, drag the file into Sideloadly, enter an Apple Account, and press
   **Start**. Sideloadly is not made by Apple and asks for that password, so **create a
   second, free Apple Account just for this**.
4. On the iPhone, open **Settings, General, VPN & Device Management**, tap the account,
   and choose **Trust**.
5. Open **Settings, Privacy & Security, Developer Mode** and turn it on. The phone
   restarts.
6. Open Farlap.

The $99 Apple Developer Program is only needed for TestFlight and the App Store.

### Apple Health

**farlap-iphone.ipa** cannot use Apple Health. The Health screen in Farlap then says
"This copy of Farlap is not allowed to use Apple Health". Everything else works.

To try Apple Health, use **farlap-iphone-health.ipa** from the same page in the same way.
It asks for the Apple Health permission. Whether Sideloadly keeps it depends on the Apple
Account: free accounts may not get it, and then Sideloadly shows an error or the app
cannot use Health. If that happens, install **farlap-iphone.ipa** again. Your activities
stay. The App Store and TestFlight versions always have Apple Health.

## What to try

**Outside, about 20 minutes**

1. Go tab, choose a sport, tap **Start**, read the explanation, and allow location
   **While using the app**.
2. Android: check that a "Farlap is recording" notification appears. iPhone: a blue
   location mark shows at the top when you leave the app.
3. Walk 5 minutes with the screen **off** and the phone in a pocket.
4. Open another app for a few minutes, then come back.
5. Stand still for a minute. The timer should pause by itself.
6. Tap **Pause**, then **Finish**, then **Save**.
7. Compare the distance with a route you know. Within about 3% is good.

**At home**

- Import a GPX, TCX or FIT file from another app or watch (Journal, Import).
- Plan a route, then record while following it.
- Make a Stretch from an activity.
- Switch the phone to dark mode, and to a large text size.

**If the recording stops by itself**, open Go, then **Recording stops by itself?**
Samsung, Xiaomi, OnePlus, and Oppo phones often close apps to save battery.

When something goes wrong, note the phone model, the Android version, what you
tapped, and take a screenshot.
