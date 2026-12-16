# ECHO.11 2027 design · Checkpoint 2 (Dial, Gallery, Science)

Checkpoint 2 rebuilds three screens against the 2027 proposal: the Dial (S06), the Gallery (S07) and Science in the Salt editorial environment (S09).
It also holds five written proposals (sections A–E). **Nothing in those proposals is built.** Each one waits for approval.

Playback, history and sync (Step H), saved frequencies, consent and analytics are reused unchanged. No new tracking, services, fonts or libraries.

## What changed

| Screen | Change |
|---|---|
| S06 Dial | Kicker ("Tuned for this afternoon · …"), large mono Hz with a separate unit, a fine ruler (minor ticks plus a longer tick at each band start), band words under the ruler, a round grayscale portrait, a serif name, a subtitle that says **Headphones** or **Any speaker** based on the audio mode, and two buttons: **Try another** and **Play**. Play uses the existing card action, so the headphones check and analytics (`place="dial"`) are unchanged. |
| S06 reason line | A long personal reason ("Tuned for you · Afternoons you come back to Alpha Clarity — 2 sessions so far.") is shown as a short kicker with the sentence underneath. The text, and what a screen reader reads, are unchanged. |
| S06 needle | It stays **white**, not aqua as drawn in S06, because of the approved rule that aqua appears only while sound is playing. |
| S06 images | The Dial and the "Start here / Your echoes" row now load `img/round/*.webp` (400 px grayscale, about 15 KB each) in place of the original PNGs (up to 2 MB). The originals are untouched and still used by the player. |
| S07 Gallery | Short lede, two lock screens per row (the third peeks in to show there are more), the name with a small download icon in place of the large Save buttons (the target is still 44 × 44 px with the same accessible label), and a mono count line. |
| S07 filters | The reference has no All / Open / Founding filter. It is kept as a quiet text row so no function is lost. **Your decision:** keep it, or remove it. |
| S09 Science | Cream "Salt" environment: back link that names where you came from (Echo, Listen, Profile; "Back" when opened from the player), a rule, "Research archive · Nº 01", a serif title with an italic second line, an honest read time computed from the text ("2 min read"), the existing photograph `schematic.png` as a 26 KB WebP, then the existing text, demo, Monroe and CIA sections and the existing disclaimer, all unchanged. |
| S09 note | A short "Not medical advice" line under the lede points to the full note at the end. |
| S09 not copied | The reference shows "Updated December 2026" and a teal line "Small studies suggest attention may shift. The evidence is still early." Neither is added: there is no real update date to show, and the sentence is a new claim that would need a peer-reviewed source first. |
| S09 old hero | The dark hero photograph (`blueprint.png`, 1.4 MB) is hidden in this environment and is no longer downloaded on the Science screen. |

## How it is built

- Same structure as Checkpoint 1: `src/echo11-2027.css` (built by `scripts/build-midnight.sh`) and `/echo11-2027.js`.
- The Dial keeps the existing `renderDial` / `setDial` / `renderSaved`. `echo11-2027.js` wraps them so the round image path is used while they render, then restores the original path. `DIAL` entries are not copied, because `tuneOnEnter` finds the current frequency by identity.
- The Salt colours are set as CSS variables on `#view-science` only. The binaural demo stays a dark panel, so its existing colours and the aqua-while-playing rule are unchanged.
- New assets: `img/round/*.webp` (22 files, 328 KB in total, largest about 23 KB) and `img/sci/schematic.webp` (26 KB).

## Rollback

Revert the Checkpoint 2 commit. Checkpoint 1 stays as it is.

---

## A. Sleep (S10–S11): implementation estimate

**What the web app can do reliably today:** Web Audio playback with a fade, screen wake lock while playing, lock-screen media controls, and detection when iOS interrupts the audio (it pauses and shows a note).

**What the web app cannot promise:** all-night playback with the screen locked. On iPhone, Safari and home-screen web apps may suspend Web Audio when the screen locks or another app takes the audio. That needs a native iOS app with background audio.

| Option | Scope | Estimate | Status |
|---|---|---|---|
| Web Sleep (recommended next) | S10 screen in Graphite Mist; S11 dim player; timer 15 / 30 / 45 / 60 / 90 min with a 60-second fade-out; "keep the screen on" wording; an honest note that the screen must stay on | about 2–3 working days, including tests | Can start after approval |
| Native all-night | Background audio, lock-screen controls, timer that survives the lock | Part of the native iOS app | Requires native iOS development |

## B. Silence and Blackout (S14–S16): data structure

On the device only. Nothing is synced or sent to analytics.

```json
"echo:silence:v1": {
  "v": 1,
  "prefs": { "minutes": 10, "chime": true },
  "sessions": [
    { "id": "s_…", "start": 1765900000000, "plannedSec": 600, "sec": 588,
      "end": "complete | stopped | interrupted", "mode": "silence | blackout" }
  ]
}
```

- At most 200 sessions; the oldest are dropped first.
- No mood, notes or health data.
- "Erase my data" must remove it too. The signed-in wipe already removes every `echo:` key; the guest erase path would be checked and covered by a test.
- Blackout is a full-black screen with a timer. It does not lock the phone or change system settings, and it relies on the existing wake lock.
- S16 "Restored" shows only this session's own minutes.
- **Approval needed:** the field list, the 200-session cap, and whether Silence minutes should count in the Mission Log.

## C. Desktop (1024–1440)

**Today:** the app is a 393 px phone column centred on a black page.

| Option | What it means | Recommendation |
|---|---|---|
| 1. Keep the column | Same as today. Lowest risk. | Keep until the mobile screens are approved |
| 2. Wide layout from 1024 px | A left rail with the five destinations in place of the bottom tabs; content up to 720 px; Listen as a 2-column list; Gallery 4 per row; Science at a 640 px reading width; the player as a panel on the right | Proposed for a later checkpoint, with screenshots first |

No desktop change is made without approval.

## D. Measurement: event names only (nothing added)

These events are **not implemented**. If approved, they would follow the existing rules: no events on preview hosts, consent respected, and no mood, health or personal data.

| Event | Parameters | Question it answers |
|---|---|---|
| `dial_tune` | `band`, `how` (`drag`, `try_another`) | Is the Dial used to explore? |
| `gallery_save` | `wallpaper_id` | Which stills are kept? |
| `science_open` | `from` (`home`, `listen`, `player`, `profile`) | Where does curiosity start? |
| `science_demo_both` | none | Does the two-ear demo get played? |
| `sleep_timer_set` | `minutes` | (after A) Which lengths fit sleep? |
| `silence_complete` | `minutes_bucket` (`5`, `10`, `20`, `30+`) | (after B) Are silence sessions finished? |

## F. Wave player and short pure sessions (new idea, from Shira's inspiration)

- **Wave progress:** in the player, the round progress ring is replaced by the waveform of the frequency itself, drawn from the real Hz value (10 Hz looks slower than 40 Hz). As the session runs, the aqua fills the wave from left to right. This fits the approved rule, because aqua appears only while sound plays. With reduced motion on, the wave is static and only the fill moves.
- **Short direct sessions:** "11 minutes · Focus" style entries, matching the website's direct listening, for example 40 Hz and 10 Hz, one tap to start.
- Cost: no new libraries (canvas or SVG), about 2 working days including tests. Not built; needs approval and a decision on whether it replaces the round photo window or sits under it.

## G. Entry flow (S01–S02): recommendation

**Today:** photo → video → welcome screen (no sign-up) → Home. That is three steps before anything useful.

**Proposed:**
- On the first launch only: one continuous intro (the photo dissolves into the video, so it doesn't jump), with **Skip** always visible, then straight to Home as a guest.
- On later launches: straight to Home.
- Sign-in lives only in the Profile, and only once it is genuinely available and approved.
- "Replay intro" in the Profile.
- No account or registration is ever required.

## E. Insights (S19): threshold

Show a pattern only after **at least 5 sessions on 3 or more different days**. Below that, show "Not enough listening yet to see a pattern" and the count so far. Insights describe listening only ("most sessions were in the evening"). They never interpret mood or health.
