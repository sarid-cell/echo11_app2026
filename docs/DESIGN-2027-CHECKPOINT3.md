# ECHO.11 2027 design · Checkpoint 3 (Intro, Welcome, Consent, Breathe)

Checkpoint 3 rebuilds the entry flow and breathing against the 2027 proposal:
- the first-launch intro (S01)
- the welcome screen (S02)
- the analytics consent sheet (S04)
- the Breathe screen (S12)
- the breathing session (S13)

Sign-in, consent storage, Google Analytics (tracking ID, events, preview exclusion), the breathing timer and streak, history and sync are reused unchanged. No new tracking, services, fonts or libraries. The app stays registration-free.

## What changed

| Screen | Change |
|---|---|
| S01 intro | Plays **on first launch only**, for 5 seconds (the length of `media/splash.mp4`). It has a "Skip intro" button (44 px) that ends it at once, and a thin progress line. Returning visitors (`echo:introSeen` or `echo:auth` set) get no video: the splash clears in about a quarter of a second. |
| S01 "jump" | Before, the opening image was a colour photograph (`astro-woman.jpg`), different from the video's first grey frame, so the picture jumped when the video started. The poster is now the video's own first frame (`img/intro-poster.webp`, 7 KB), so the start is seamless. The original image and video are untouched. |
| S01 replay | Profile › **Replay intro** plays it again. When it ends, or is skipped, you return to Profile with focus on the same row. The welcome screen is not shown again. |
| S02 welcome | The wordmark is centred at the top, over a full-bleed grayscale photograph. Mono kicker, serif "Find your frequency.", one white "Begin listening" pill, and a footer reading "Not a medical device · Terms · Privacy". The fake "9:41" status bar is hidden. |
| S02 copy | "22 frequencies and guided breathing for calm, focus and rest. Free in the founding beta. No account needed." The reference also mentions a sleep room and silence. They are not built yet, so they are not advertised. The kicker reads "Binaural · Tones · Breath" in place of "… · Silence" for the same reason. |
| S02 sign-in | Google and email buttons stay hidden unless a sign-in method is configured and switched on (unchanged gating). "Sign in with Apple" from the reference is not shown, because it does not exist. |
| S04 consent | A bottom sheet with a grab handle, a shield icon, a serif title, two lines ("Shared only if you allow" / "Never sent to analytics"), two equal buttons, and "Change it any time in Profile › Account & privacy". |
| S04 honesty | The reference says listening history is "never shared". That is not accurate: with consent, the app sends which frequency or breathing pattern was played and for how long. The sheet says exactly that. It lists what is never sent: mood check-ins, email address, saved list. |
| S04 wording | The first paragraph ("Allow optional analytics? We use Google Analytics …") and the buttons "Decline" / "Accept" keep their approved wording. Storage, timing and behaviour are unchanged. While the mini player is up, the compact card under the header from Round 3 is kept, so the screen does not stack three layers at the bottom. |
| S12 Breathe | Lede "Gentle, comfortable breathing at your own pace. Stop any time." A Calm reset card showing the chosen rhythm and length. Rhythm chips (**Calm, in 4 · out 6, is the default**; Box and 4-7-8 are marked as having holds). Length chips 1 / 3 / 5 min. A soft-tone switch. A short note that this is not medical advice. Choices are remembered on this device. The Preview note is removed. |
| S12 not copied | "Audio guides" (Settle in · voice, Evening wind-down) and "Your videos" are not shown, because they do not exist yet. |
| S13 session | Graphite Mist background, "Life support · Calm reset", the serif cue inside the circle ("Breathe in" / "Breathe out"), a mono sub-line ("4 · gently through the nose"), progress dashes, "Breath 2 of 18 · 2:41 left", Close / Pause, and the safety line "If you feel light-headed, return to normal breathing. Stop at any time." |
| S13 not copied | "Turn off visuals · voice only" is not shown, because there is no voice guide yet. The reference button "End" keeps the existing label "Close". |

## How it is built

- The splash boot script in `index.html` was rewritten in place. It keeps:
  - the boot-failure retry (no Skip button on failure)
  - tap, Enter, Space or Escape to continue after 1.2 s
  - the hand-off to the welcome screen

  It adds:
  - the first-launch flag `echo:introSeen`
  - the Skip button
  - `window.echoIntro.replay()`

  The video is removed from the page once the intro ends, so the iOS autoplay safety net cannot restart it in the background.
- The Breathe screen drives the existing Calm reset. Start opens it, selects the chosen rhythm and length, and presses its Start. So `breath_start` / `breath_complete` (with `pattern`), the timer, Pause, the streak and the soft tone all work as before. The only change is that Calm, not 4-7-8, is now the default. The 2027 screen keeps its own choice (`echo:u:breathPat`, `echo:u:breathMin`), so an older 4-7-8 choice from the previous setup does not override the new default.
- The session's progress line is computed on the device from the existing cue and timer. Nothing new is stored or sent.
- Reduced motion: the breathing circle does not animate and the intro progress line is hidden. The cue text and the timer still change.

## Rollback

Revert the Checkpoint 3 commit. Checkpoints 1 and 2 stay as they are.

## Waiting for approval (unchanged from Checkpoint 2)

Proposals A–G in `DESIGN-2027-CHECKPOINT2.md` are not built:
- Sleep
- Silence
- desktop
- measurement
- Insights threshold
- wave player and short sessions
- entry-flow variant

For G: this checkpoint follows the S01 → S02 order from the brief. Going straight from the intro to Home, with no welcome screen, is a small change if you prefer it.
