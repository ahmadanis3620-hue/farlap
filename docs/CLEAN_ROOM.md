# Clean-room record

Farlap is an independent activity tracker. It covers the same kinds of tasks as
Strava and similar apps. It contains none of Strava's code, artwork, text, or data.
This file records how that was done, in case anyone asks.

## Rules

1. **No decompiling.** Strava's app has not been downloaded, unpacked,
   decompiled, or traffic-captured for this project. Section 19 of Strava's Terms
   (effective 2026-09-28) forbids reverse engineering.
2. **Public sources only.** The feature list comes from public articles and
   reviews about what the app does for its users.
3. **No Strava API.** Strava's API Agreement (effective 2026-06-01) says API
   users may not build apps that compete with it. Farlap never calls it. People can
   import files they exported themselves.
4. **No borrowed look.** No orange brand colour, chevron, logo, icon, layout,
   or product wording from Strava. We use our own names (below).
5. **No borrowed formulas.** Every calculation comes from published science or
   basic geometry, and the source is named in the code.

## Names we use

| Concept | Farlap's word | Strava's word, which we avoid |
| --- | --- | --- |
| Like an activity | Cheer | Kudos |
| Timed stretch of road or trail | Stretch | Segment |
| Group | Crew | Club |
| Goal over a period | Quest | Challenge |
| Live location sharing | Safety link | Beacon |
| Training load trend | Form | Fitness & Freshness |
| Effort score | Load | Relative Effort |

## Patents checked

Read from the published claims on Google Patents on 2026-12-21. This is an
engineering note, **not legal advice**. Have a patent attorney confirm it before a
wide launch.

| Patent | What the independent claims require | How Farlap differs |
| --- | --- | --- |
| US 9,116,922 (est. expiry 2031) | A user-defined segment, a *virtual start line* oriented to the path, and an *extrapolation* of the effort that crosses it | Stretches are matched by the shape of the recorded points. No start line is built, no crossing is tested, and nothing is extrapolated. |
| US 9,297,651 (est. expiry 2034) | Activities from many GPS devices combined into a preference map, then used to suggest routes | Farlap never combines different people's activities into a map. Routes come from the points the user places. |
| US 9,778,053 (est. expiry 2034) | Activities from many GPS devices combined into a preference map | The heatmap shows only the signed-in person's own activities, drawn on their phone. |

**Do not add** a community heatmap, popularity-based routing, or start-line
segment timing without legal advice.

## Where REA fits

[REA](https://github.com/morluto/rea) is for analysing software you own or are
authorised to examine, and its disclaimer excludes copying proprietary software.
We use it only on **our own** release build, to check the permissions, exported
components, and signature before upload. See [RELEASE.md](RELEASE.md).
