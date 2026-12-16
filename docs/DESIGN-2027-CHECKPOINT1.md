# ECHO.11 2027 design · Checkpoint 1 (Home → Listen → Player)

Checkpoint 1 starts the structural redesign. Phase 1 changed how the app looks; this checkpoint changes how it is organised, on three screens: Home (S03), Listen (S05) and the Player (S08).
The audio engine, history and sync (Step H), saved frequencies, consent and analytics are reused as they are.

## What changed

| Area | Change |
|---|---|
| Navigation | Five tabs: **Echo, Listen, Sleep, Breathe, Silence**. The profile opens from the avatar. Dial and Gallery move inside Listen, and Science is reachable from Home, Listen and the player. |
| Home | Date and time eyebrow, time-aware greeting, one **recommendation card** (photo, name, Hz, headphones or any speaker, one-tap play, or Resume while a session is open), a 2×2 intent grid (Focus, Calm, Sleep, Silence) and a **Mission Log** line from the on-device history. The streak, large stats and Founding labels are no longer on Home; they stay in the profile. |
| Hero video | Still the original `media/hero.mp4`, full-bleed, muted, looping, no controls. It plays only while Home is on screen, the page is visible, no session is playing and reduced motion is off. |
| Listen | Frequencies / Dial / Gallery segments, filters (All, Focus, Calm, Sleep, Headphones, Any speaker) and a list with round portraits. |
| Headphones label | Taken from the audio code: binaural beats play a different tone in each ear, so headphones are required; pure tones play the same tone in both ears, so any speaker works. |
| Player | Chevron to minimise, "Now playing · band", mode and ambience pills, elapsed and time left, length / play / **Stop**, and "Why N Hz? Research archive". |
| Sleep, Breathe, Silence | Interim screens, clearly marked. Sleep lists the slow frequencies and plays them for real; Breathe opens the existing calm reset; Silence says it is not built yet. |
| Thumbnails | `img/thumb/*.webp`: 192 px grayscale crops of the existing photographs (about 6 KB each). The originals are untouched. |

## How it is built

- `.device` carries `data-ui="2027"`. `src/echo11-2027.css` uses `U` for `.device[data-ui="2027"]`; `scripts/build-midnight.sh` expands it and minifies to `/echo11-2027.css`.
- `/echo11-2027.js` is a small script with no dependencies. It registers the new views with the existing `showView`, filters the list, mirrors the existing Home and player state into the new elements, and pauses the hero video when it is not visible. It does nothing if `data-ui="2027"` is missing.
- Bottom space on every screen uses the measured `--chrome-pad`, so the last item is never hidden behind the tab bar or the mini player.
- After a rebuild, update the `?v=` stamps in `index.html` to the first 8 hex characters of each file's sha256.

## Rollback

Revert the Checkpoint 1 commit. Removing `data-ui="2027"` alone is not enough, because the tab bar and Home markup changed.

## Not in this checkpoint

Onboarding (S01–S02), the consent sheet (S04), the Dial and Gallery layouts (S06–S07), Salt Science (S09), the Sleep player, the Breathe pacer, Silence/Blackout (S10–S16), and the Profile, Insights, History, Saved and Account layouts (S17–S22).
