# ECHO.11 2027 design · Checkpoint 4 (Profile: S17–S22)

Checkpoint 4 rebuilds Profile against the 2027 proposal: the hub "You" for a guest (S17) and a member (S18), and its four sub-pages: Insights (S19), History (S20), Saved (S21) and Account & privacy (S22).

History, moods, sync, sign-out, deletion, consent and Google Analytics are reused unchanged. No new storage keys, tracking, services, fonts or libraries. Nothing new leaves the device. The app stays registration-free, and guest access is unchanged.

## What changed

| Screen | Change |
|---|---|
| S17/S18 hub | Full-screen, with no header bar or tab bar. "‹ Echo" goes back to Home. Round grayscale photo, serif name, mono line "FOUNDING BETA · SINCE 2026", and the account state line. Three stat tiles, a quiet one-line "Everything is open" card, and a grouped list: **Insights · Mission log**, **History** (session count), **Saved frequencies** (count), **Account & privacy**. Below it are the existing rows: Replay intro, The science, disclaimer, support, privacy, terms, echo11.app, YouTube. |
| S17 guest card | The reference shows "Sign in to keep it across devices". The guest account card appears only when a sign-in method is configured and switched on (unchanged gating), so no sign-in is advertised while none is available. |
| S17/S18 stats | The tiles keep the existing content: Streak, This week, Sessions. The reference's "Listened" and "Silences" are not shown. Silence sessions are not recorded yet (see Proposal B). |
| S19 Insights | Kicker "Mission log", Week / Month / All, and three tiles: listening time, sessions and days. A 24-hour bar chart of when sessions start, in white and grey only (aqua stays reserved for sound that is playing). A sentence "Most sessions start between 20:00 and 23:00." appears only with **5 or more sessions on 3 or more different days** in that period (Proposal E). Below that it says "Not enough listening yet to see a pattern". Then "Most played", the top three with their round photographs, and the existing listening-pattern panel with its "not medical advice" note. |
| S19 not copied | The reference has Breathing and Silence tiles. They are left out because breathing and silence time are not recorded in history. The reference's suggestion "Try Alpha Clarity before 22:00?" is also left out: no new suggestions were added, and the existing pattern panel keeps its own wording. |
| S20 History | The existing rows (frequency, Hz, time, status, mood if given, minutes, route) are grouped by day: **Today, Yesterday**, then a weekday name for 2–6 days ago, then a date. Footnote: "Sessions under one minute are not counted. History stays on this device; with an account it also syncs to your account." "Show earlier" works as before. |
| S20 not copied | The Listening / Breathing / Silence tabs are left out because only listening is recorded. |
| S21 Saved | One row per saved frequency: round photo, name, Hz · band · Headphones or Any speaker. Tapping it opens the player. A 44 px remove button is labelled "Remove *name* from saved". Removing uses the library's own path (`echo:saved`, then the library and player refresh, then account sync as before), announces "*name* removed from saved." and moves focus to the next row. "Open the library" goes to Listen. |
| S21 not copied | "Play all saved" (there is no queue) and swipe-to-remove (a button is clearer and works with a keyboard and VoiceOver). |
| S22 Account & privacy | The existing section: the account card (members), Optional analytics switch, Sign out / Delete (members), or Leave guest mode / Erase my data (guests). Added: an information row "Mood check-ins stay on this device · Never synced, never shared". This is true today: moods are kept in `echo:moods` and never sent. |
| S22 not copied | "Export my data" (no export exists yet), and "Signed in with Apple" (Apple sign-in does not exist). |
| Home | The Mission log row on Home now opens Insights directly. |

## How it is built

- The profile markup keeps every section in place. `#view-profile[data-sub=insights|history|saved|account]` shows one section with CSS. With no `data-sub` the view is the hub. No section was moved or removed, so the account script, the history renderer and the sync code work as before.
- New markup:
  - the sub-page header (`#u-psub-head`, "‹ You", kicker, serif title)
  - the hub list (`#u-pnav`)
  - the Saved list (`#u-saved`)
  - the Insights container (`#u-ins`)
  - the History footnote
- Day labels are written as a `data-day` attribute on the first row of each day and drawn by CSS. The number of rows in `#hist-list` does not change.
- Insights reads `EchoHistory` (sessions on this device, plus earlier account sessions once loaded) and adds up the seconds. If the total includes older sessions that are kept only as a summary, a footnote says the figures use the sessions on this device.
- `window.echoProfile.open(name)` / `.close()` opens a sub-page from code (Home and the tests use it). From a tap, focus moves to the sub-page title. "‹ You" or Escape returns to the hub, restores the scroll position and focuses the row you came from. Leaving Profile resets it to the hub.
- Narrow phones (≤ 360 px): the photo and name are smaller, and the meta line stacks.

## Checks

- Regression suites, unit tests and the Google Analytics check: see the report.
- New profile test: 42/42 (an earlier draft said 40/40; see DESIGN-2027-CHECKPOINT4-CORRECTIONS.md).
- axe (WCAG 2.1 AA) on the hub and all four sub-pages, guest and member: 0 violations.
- 320 / 375 / 430 px: no sideways overflow, and no clipped numbers or names.

## Rollback

Revert the Checkpoint 4 commit. Checkpoints 1–3 stay as they are.

## Waiting for approval (unchanged)

Proposals A–G in `DESIGN-2027-CHECKPOINT2.md` are not built. Insights follows E's threshold (5 sessions on 3 days) because it is the more careful choice. If you prefer a different number, it is a one-line change.
