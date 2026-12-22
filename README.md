# Farlap

A free activity tracker for runs, rides, walks and hikes. No subscription, nothing
locked, and no account needed. Built with Expo and React Native for Android and iOS.

**Status:** in development. Not in the stores yet.

## What is where

| Folder | Contents |
| --- | --- |
| `mobile/` | The app |
| `mobile/src/core/` | Distance, splits, records, training load, matching, file import. Plain TypeScript with tests. |
| `mobile/src/recording/` | The GPS recorder |
| `supabase/` | Optional server for the social features, with access-rule tests |
| `site/` | Public pages: privacy, terms, account deletion, live safety link |
| `docs/` | Plan, feature map, release steps |

## Run it

You need [Node.js](https://nodejs.org) 24.

    cd mobile
    npm install
    npm run web          # quick look in a browser, no background recording
    npm test

To use it on a phone, build it with `npx eas-cli@latest build --profile preview`, or
download the test app from the **Android** workflow on GitHub. Expo Go does not work,
because the app uses its own map and background recording code.

On Windows, run the tests from a path with a capital drive letter (`D:\`, not `d:\`).
Vitest fails to start otherwise.

## Credits

Maps by [OpenFreeMap](https://openfreemap.org), © [OpenMapTiles](https://openmaptiles.org),
data from [OpenStreetMap](https://www.openstreetmap.org/copyright).
