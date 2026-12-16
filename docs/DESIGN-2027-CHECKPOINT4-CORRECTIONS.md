# 2027 redesign · Checkpoint 4 corrections

One correction pass on PR #32, following the review of af9212b. Preview only. Nothing was merged or deployed. Supabase, SQL, auth settings, GA4 and the website were not touched, and no new data is collected.

## 1. Insights accuracy

One shared calculation, `window.EchoStats` (top of `echo11-2027.js`), is now the only source for:
- Home's Mission log
- the Profile hub figures
- Insights

It is pure. It does no DOM work and no storage writes, and its clock can be passed in.

| Rule | Before | Now |
|---|---|---|
| Week | Home and Profile: Monday to now. Insights: rolling 7 × 24 h | Monday 00:00 local to now everywhere, labelled **This week** |
| Month | Rolling 30 days, labelled "Month" | Rolling 30 days, labelled **Last 30 days** |
| Minimum for a pattern | Insights: 5 sessions on 3 days. Home and old panel: 3 sessions | **5 qualifying sessions on 3 different local dates** in the period, everywhere |
| Time window | First busiest 3-hour window, even on a tie, with no majority test ("Most sessions…") | Shown only when one window holds **more than half** of the sessions and no separate window does as well. Wording: "6 of 8 sessions started between 19:00 and 22:00." |
| Tie, exactly half, spread out | Highlighted an arbitrary window | "Start times varied…", with no highlight |
| Below the minimum | "Not enough listening yet…" | A neutral count, for example "3 sessions on 3 days." |
| Duration | Summed, then rounded | Seconds summed first, then rounded once (unchanged on Profile, now the same on all screens) |
| Partial history | A footnote on Insights only | "Partial history: …" whenever sessions known only as a total could fall in the period |
| Chart | `aria-hidden` bars only | Bars, plus a text summary for screen readers ("Start times, this week: 2 sessions at 19:00, …") |

Other changes:
- The older pattern and suggestion panel (`#ai-panel`) is no longer shown in Insights.
  - Its threshold is now also 5 sessions on 3 dates.
  - Its "try nudging a couple to 20" prompt was removed.
- Counts stay visible from the first qualifying session.
- The 60-second history rule and the device-only mood policy are unchanged.

**Tests.**
- `stats-unit.js` runs with a fixed clock (Wednesday 16 Dec 2026) in two time zones, 33 checks. It covers:
  - both recording examples (2 of 8, 2 of 12)
  - 3 sessions
  - 5 sessions on 2 dates, and 5 on 3 dates
  - a tie, an ambiguous majority, exactly half and a clear majority
  - a window across midnight
  - the Monday boundary, both sides
  - a rolling-30-day edge
  - rounding (89 + 89 + 89 s = 4 min)
  - partial history, de-duplication and order independence
- `stats-ui.js` runs in a browser with a fixed clock, 61 checks. Home, the Profile hub and Insights show identical figures for identical data and periods.

## 2. Visual hierarchy (preview)

**Type and colour**
- Instrument Serif for major titles. Outfit for the interface: 17–18 px body, 14–15 px secondary.
- IBM Plex Mono only for short labels, at 12–12.5 px with .06–.08em tracking. Figure labels that wrapped in capitals are now sentence case.
- Lighter graphite surfaces: `--surface #171B21`, `--raised #222831`, borders at 12% white. Muted and faint text are lighter.
- `#2DD4F0` marks selected states and key links, always with a second cue:
  - chips: a 2 px border and a ✓
  - segmented controls and the gallery filter: an underline bar
  - the tab bar: a top bar
  - key links: underlined
- Live playback keeps a stronger aqua glow on the play button and on the Home card.
- Breathe has a quiet ice-blue centre and now sits nearer its controls.
  - Its position is computed from the stage, so it holds at every height.
  - With reduced motion, the circle no longer jumps in size; brightness marks in and out instead.
- Blackout stays black.

**Profile**
- "You" title.
- Distinct guest card: "Everything works without an account. Your history stays in this browser."
- The member card has an aqua edge and the sync state.
- The founding label is shown to signed-in members only.
- "Everything is open during early access." is one line.
- The figures are Sessions, Listening time and Active days, for **This week (since Monday)**.
- The streak is no longer shown here. `echo:streak` and the history are untouched.
- Legal, safety and support rows are unchanged.

**Home**
- The original video is kept.
- Intent tiles are 88 px or taller with 18 px titles, and the decorative sub-labels are gone.
- The greeting is shorter: the eyebrow is "Wednesday · 21:30", without "· Evening echo".

**Listen**
- Two filters that combine: What for (All, Focus, Calm, Sleep) and Playback equipment (Headphones, Any speaker).
- An empty combination says why, for example "All Focus frequencies here are binaural…", and offers "Show all Focus".
- Binaural is never listed as speaker-compatible.
- The circles vs rounded-squares comparison is a capture only. The build is unchanged.

## 3. Player

**Session length**
- Reproduced at 320 px with the menu open: the menu ran from −126 px.
- Cause: `echo11-web.css` `.pl-row .pl-lenmenu {right:0}` aligned the menu's right edge to a trigger that now sits on the left.
- Fix: it now opens as a centred sheet inside the screen with all seven options: 5, 10, 15, 20, 30, 45 and No limit.
- `lenmenu.js` checks it with the menu OPEN: tone and binaural, playing and paused, at 320, 375, 390 and 430 px, a 560 px-tall screen and 130% text. 192 checks.

**Home playback card**
- One playback control.
- During a session the card reads "Now playing" with Pause, or "Resume" with Resume after Pause.
- Tapping the card reopens the same session.
- The mini player is not drawn on Home. It stays on the other screens.

**Stop**
- Stop ends the session and clears its Resume offer.
- How:
  - It removes `echo:open`, exactly as a completed session already does.
  - A signed-in device then records "nothing to resume" through the existing path.
  - No new storage key, sync field or migration.
- The eligible history entry is kept (60 s rule).
- The next Play starts a new session at 00:00.

**Bug found and fixed:** the Stop button popped the player's history entry while the player was still closing. The back handler then "minimised" it, which re-saved the resume point 3 ms after it was cleared. The pop now waits until the player is hidden.

**Interruption recovery is unchanged:** closing the tab while playing still offers Resume. `homeplay.js` checks this, 19 checks.

## 4. Decisions

- **E.** Follows section 1. Export my data is deferred. The gallery filter stays available, visually secondary.
- **G.** First visit: intro → Skip → Welcome → Begin listening → Home. Returning visit: straight to Home.
  - Google and email appear only in the preview simulation (`?preview=welcome&email=1`, labelled "PREVIEW · SAMPLE DATA · NOTHING IS SAVED").
  - Public registration stays off. Consent and privacy links are kept.
  - Checked by `entry.js`, 13 checks: no requests to Google or Supabase, and the consent choice persists.
- **A and B.** Proposals only (below). Nothing was built.
- **C, D and F.** On hold: no desktop work, no new tracking, no waveform.

### A. Sleep, speaker-first (proposal)

**What**
- A Sleep screen that leads with sound that works on any speaker.
- **Brown noise** generated in the browser: white noise through a leaky integrator, which gives a true 1/f² spectrum. No audio file, no library, no network.
- Timer: 15 / 30 / 45 / 60 / 90 min or No limit, with a 60-second fade-out.
- Below it, a separate group: **Binaural for sleep · headphones only**, the four existing sleep frequencies.

**Honest limit:** on iPhone, Safari and home-screen apps may stop Web Audio when the screen locks. The screen has to stay on (dimmed, with wake lock). All-night playback with the phone locked needs the native app.

**Data, recommended**
- Brown-noise time stays on the device, separate from listening history.
- It is not synced and not shown in Insights.
- No new analytics events.

Counting it in history would need a decision about the account database's `category` values and the event definitions, so that is a separate approval.

**Estimate:** 3–4 working days including tests. A real-iPhone check by you is needed for the lock behaviour.

### B. Silence (proposal)

**What**
- An independent silent timer, with no audio unless the optional end cue is on.
- 5 / 10 / 20 / 30 min.
- **Hide clock**: a full black screen with only a stop control.
- **Restored**: an end screen with this session's own minutes.

**Data**
- On the device only (`echo:silence:v1`, the structure proposed at Checkpoint 2, capped at 200 sessions).
- Silence minutes are kept **separate** from listening minutes and Insights.
- Nothing is synced or sent to analytics. Erase my data removes it.

**Web limits**
- Browsers slow or pause timers when the screen locks or the tab is hidden.
- The elapsed time stays right because it is computed from timestamps.
- The end cue cannot sound while the phone is locked or the page is suspended. The screen says so.

**Estimate:** 2–3 working days including tests.

## 5. Status: history, accounts and measurement

The v3 plan (15 Dec, "Accounts, History and Measurement Plan v3") is a pre-implementation audit. Its findings were addressed in PR #27 (Steps O+C, Step H and the Step H reliability fixes). The redesign PRs #28–#32 are stacked on PR #27 and did not change that logic. This pass changes only presentation, and the Stop path described above.

Key: ✅ done · ⚠️ partial · ❌ not done · ❓ unverified

| Area | Code | Mock / local tests | Real end-to-end | Production |
|---|---|---|---|---|
| Listening history (device, real seconds, 60 s rule, one entry per session) | ✅ PR #27 Step H | ✅ steph, steph-review, unit tests | ❌ not run against a real account | ❌ PR #27 not merged |
| Account isolation (owner lock, per-account entries, sign-out order) | ✅ | ✅ in-memory account tests | ❌ two real accounts never tested | ❌ |
| Row-level security | ✅ migration files | ✅ local Postgres only | ❓ never applied to Supabase | ❌ |
| Google / email sign-in | ✅ gated, hidden unless configured | ✅ preview simulation only | ❌ no provider configured | ❌ off (on 15 Dec the server reported accounts disabled; not rechecked) |
| Sync (outbox, merge by id, saved tombstones, newer resume point wins) | ✅ | ✅ mocked client | ❌ | ❌ |
| Consent (sheet, decline keeps listening, withdraw in settings) | ✅ | ✅ local and preview | ❓ not checked in GA4 DebugView | ❓ depends on what is merged; nothing changed here |
| GA4 events | ✅ PR #27 | ✅ ga-check (no network) | ❓ not verified in DebugView | ❓ GA4 settings unchanged in this redesign |
| Database migrations 0001 (edited), 0002, 0003 + rollbacks | ✅ files in repo | ✅ local Postgres | ❌ never applied | ❌ |

### Changes from the v3 event definitions (as implemented in PR #27)

| v3 | Implemented | Why |
|---|---|---|
| `listen_60s` | `frequency_progress` with `minute: 1` at 60 s, then 5 / 10 / 20 | One event family with milestones instead of one fixed event |
| `listen_seconds_delta` | Kept, on `frequency_progress` and `frequency_stop` | Same meaning |
| `sync_error` with `stage` (push/pull) and `code` (HTTP) | `sync_error` with `reason`: `offline` / `server` / `limit` / `rejected` / `storage` | No HTTP codes leave the device; the reason is enough to act on |
| `sign_up` / `login` + `method` | Same, plus `auth_start`, `invite_shown`, `invite_dismissed` (method and placement only) | Funnel steps; never an email, ID or token |
| `account_state` on every app event | Same (`guest` / `signed_in`) | — |
| Resume point saved to the cloud every 15 s | History checkpoint at 60 s, then every 30 s and on pause, lock or close | Fewer requests; the device stays the source of truth |

This correction pass adds no events and changes no event.

### Test count: 40/40 vs 42/42

The Checkpoint 4 document said 40/40. That figure came from the first full run. Two regression checks for the "Days" tile were added after the `undefined` bug, and the final run was 42/42. `DESIGN-2027-CHECKPOINT4.md` now says 42/42.

After this pass `prof4.js` has 48 checks (48/48). It now compares every number against the shared `EchoStats` calculation, instead of a rolling 7-day count.

### Tests changed because the rules changed

Each test below was changed only where it encoded a rule this pass replaced. Copies of the old versions are kept next to them (`*.before-c4r.js`).

| Test | Old expectation | New expectation | Why |
|---|---|---|---|
| `prof4` Insights | Rolling 7 days; "Most sessions start…"; pattern panel visible; "Not enough listening yet" | Monday→now; "6 of 8 sessions started…"; no pattern panel; threshold sentence; Last 30 days label; hub = Insights tiles | Section 1 of the brief |
| `steph-review` R1a, R1f | Hub "Sessions" tile = account total; streak tile | History count = account total (620); hub shows this week from `EchoStats`; no streak tile | One labelled period on the hub; streak hidden |
| `steph`, `steph-review`, `listen` (end a session) | Tap the mini player's × on Home | On Home: open the player from the live card, then Stop. Off Home the × is still used | Home has one playback control |
| `layout`, `layout2027` | Mini player measured on Home | A mini player hidden by CSS counts as hidden | Same |
| `r3` consent with mini player | Measured on Home | Measured on Listen, where the mini player still shows | Same. On Home with nothing chosen yet, the Checkpoint 3 consent sheet shows as usual |

### Remaining app-wide accessibility issues

axe (all screens, 390 × 844), latest run: **7 nodes**, all `label-content-name-mismatch`. The count was 8 at Checkpoint 4 and 24 before the redesign. None comes from this pass. The new Home live card was flagged and fixed: its accessible name now starts with the visible text.

| Where | Element | Issue |
|---|---|---|
| Listen › Frequencies | 4 rows with a mode badge (`button[data-i=2,5,8,10]`) | The spoken name does not contain the visible badge text |
| Listen › Dial | `#dial-card` | Same |
| Research archive (S09) | `#sd-left`, `#sd-right` (stereo demo) | Same |

Other checks (same run):
- **Touch targets under 44 px: 26** (35 before the redesign):
  - 22 stops on the Dial track, 32 × 62 px each (unchanged in this pass).
  - 2 text links in the Home footer.
  - 1 disclaimer link in S09.
  - The player's "Wellness, not medical" line.
- **Text under 11 px: 6** (25 before):
  - The mini player's time.
  - Two Gallery lock-screen labels, which imitate a phone lock screen.
- **Infinite animations under reduced motion: 0.**
