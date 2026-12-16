# ECHO.11 2027 design · Phase 1 (Midnight)

Phase 1 applies the approved 2027 design system to the screens the app already has.
It changes how the app looks. It does not change what the app does.

## What changed

| Area | Change |
|---|---|
| Ground | The light-grey interface is replaced by **Midnight**: ground `#050607`, surface `#101316`, raised `#191D21`. |
| Type | **Instrument Serif** for headlines, **Outfit** for the interface, **IBM Plex Mono** for labels. All three are self-hosted in `/fonts` (SIL Open Font License). The Geist and Newsreader CDN fonts are gone, which removes three third-party origins from page load. |
| Wordmark | The ECHO.11 wordmark with its two parallel lines (the same drawing as echo11.app). It is defined once, as an SVG `<symbol id="echo-mark">`. |
| Player | The frequency portrait sits in a **circular spacecraft window**. A thin ring around the window shows session progress. The abstract sphere is hidden in Midnight but kept in the page. |
| Mini player | The same portrait appears in a small round window. |
| Signal rule | **Aqua `#2DD4F0` means one thing: sound is playing now.** It appears only on the player ring, the elapsed bar, the signal dot and the mini-player window ring, and only while audio plays. When paused, these turn grey. |
| Band colours | The violet and blue band tints fold into the monochrome palette. Band names stay in the text. |
| Buttons | Primary actions are light pills on dark. Secondary actions are outlined. Destructive actions are red (`#E5675B`). |
| Accessibility | Back buttons, the mini-player close button and the gallery Save button grow to 44 pt. Labels are at least 11 px. Reduced motion stops the slow portrait drift and the ring transition. |

## Unchanged

- The intro video (`media/splash.mp4`) and the Home hero video (`media/hero.mp4`).
- Every script, ID, event and storage key: playback, history (Step H), sync, saved frequencies, guest access, consent, privacy settings and analytics.
- The four tabs (Echo, Dial, Gallery, Science). The new five-room navigation belongs to a later phase.

## How it is built

- `src/echo11-midnight.css` is the readable source. A selector starting with `M` means `.device[data-atmos=midnight]`, which is enough specificity to win over the older rules, including the inline `<style>` blocks later in the page.
- `scripts/build-midnight.sh` expands `M` and minifies the result to `/echo11-midnight.css` with csso.
- `index.html` loads it after `echo11-app.css` and `echo11-web.css`, and starts the device in `data-atmos="midnight"`.
- After a rebuild, update the `?v=` stamp in `index.html` to the first 8 hex characters of the file's sha256.

To roll back the look without touching any behaviour, set `data-atmos="daylight"` on `.device`, and set the same value in the tweaks defaults. The Midnight tokens apply only under `data-atmos="midnight"`, so the old light theme comes back as it was (checked in a browser). One difference remains: Geist and Newsreader are no longer loaded from the CDN, so the light theme would use the system font until those links are restored. For a full rollback, revert the Phase 1 commit.

## Later phases (not in Phase 1)

- Graphite Mist for Sleep and Breathe, and Salt Editorial for the research archive.
- Pure black for Blackout and the Silence module.
- The five-room navigation (Echo, Listen, Sleep, Breathe, Silence), Insights, and the new Home intents.
