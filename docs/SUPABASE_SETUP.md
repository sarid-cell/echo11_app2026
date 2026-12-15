# Optional accounts (Supabase, free plan)

echo works with no account. The anon key is not stored in this repo.

A sign-in button (welcome screen, the one-time invite after a first session of 60+ seconds, Profile) appears only when all of these hold:

1. `SUPABASE_URL` and `SUPABASE_ANON_KEY` are set on the server. Otherwise `/api/supabase-config` answers `{ "enabled": false }`.
2. `ECHO_AUTH_METHODS` lists the method: `google`, `email`, or `google,email`. Missing or empty means no button anywhere.
3. Supabase reports the provider switched on (`/auth/v1/settings`, read by the browser with the public anon key).

Otherwise the welcome screen is the guest-only "Begin listening" screen.

Before public sign-up: history persistence (Step H) must be finished and tested, and the history migration applied. Until then, keep `ECHO_AUTH_METHODS` unset in Production.

To review the design on a preview without any sign-in: add `?auth_demo=1` (buttons, email code step, nothing is sent) or `?auth_demo=invite` (also opens the invite). Both are ignored on www.echo11.space.

Preview links for design review (also ignored on www.echo11.space):

| Link | Shows |
|---|---|
| `?preview=welcome` | The welcome screen with Continue with Google, even if this browser already entered the app |
| `?preview=invite` | The one-time invitation after a session |
| `?preview=guest` | The guest profile: account state, the free-account card, sample history |
| `?preview=member` | A signed-in profile with a sample account and sample history |
| `?preview=member&sync=pending` / `offline` / `failed` | The same profile in each sync state. Plain `?preview=member` shows the success state, labelled "(sample)". Outside a preview, "synced" appears only after every write and read in the last sync succeeded. |

Add `&email=1` to also show the email option. In these links the page runs on in-memory storage seeded with sample data, so the history really stored on that device is not read or changed, no account is created, no email is sent, Supabase is not called and analytics stay off. Delete and sign-out only show "Preview only". Closing the tab ends the preview.

The project to use:

- URL: `https://nomtmlidkuhkllniaytu.supabase.co`
- Project ref: `nomtmlidkuhkllniaytu`
- Plan: Free

## 1. Run the migrations (in order, only after approval)

**Release gate:** sign-in stays off until the three files below have been reviewed, approved and run, in this order. The app's Step H code writes columns that exist only after `0002`. If sign-in is turned on without them, every history upload fails. Nothing is lost, because sessions wait on the device, but nothing syncs either.

In the Supabase dashboard, open SQL Editor and run each whole file, in this order:

1. `supabase/migrations/0001_listening_history.sql`
2. `supabase/migrations/0002_step_h_history.sql`
3. `supabase/migrations/0003_step_h_guards.sql`

`0001` creates four tables (`listening_history`, `bookmarks`, `resume_state`, `breath_streak`). Each row has `user_id` pointing at `auth.users`. Row Level Security is on and forced. The `anon` and `public` roles have no access. The `authenticated` role can select, insert, update, and delete only rows where `user_id = auth.uid()`. There is no public read.

`0002` (Step H) does the following:

- **Mood leaves the server.** It drops the `feel` column. A guard stops the whole migration, and changes nothing, if any row has a value in `feel`. A read-only check on 2026-12-15 found that `listening_history` did not exist yet in the active project, so no mood was ever stored.
- **New columns:** `listened_seconds`, `planned_seconds` (empty for sessions with no time limit), `status`, `ended_at` and `updated_at`. Checks enforce the rules:
  - only sessions with at least 60 seconds of real playback;
  - `status` is one of in_progress, completed, stopped or unlimited;
  - "completed" needs a planned length;
  - `client_key` is at most 80 characters.
- **Removals sync between devices:** `bookmarks` gets `deleted_at` and `updated_at`, so removing a saved frequency on one device removes it on the others.

`0003` (Step H reliability guards) does the following:

- **The newer change wins.** A late upload never lowers a session's listened seconds and never undoes "completed". Saved frequencies, the resume point and the breathing streak ignore a write older than what is stored. A time more than 5 minutes in the future (a device clock running fast) is pulled back to the server's time.
- **Limits:** at most 20,000 history rows and 200 saved frequencies per account (about 4 MB); text lengths that match what the app sends; resume time 0–86,400 s; no session dated more than a day ahead. When the account is full, the app keeps newer sessions on the device, says so, and keeps syncing everything else.
- **`listening_summary(tz)`:** sessions, minutes, current and best streak and the last day listened, over the whole account and in the person's own time zone. It runs as the signed-in person, so row-level security applies. `anon` cannot call it. If it is missing, the app falls back to the count from its last download.
- **Policies** keep the same rules, written with `(select auth.uid())`, which Postgres evaluates once per query instead of once per row.

All three files are safe to run twice: `0001` drops each policy (if present) before creating it, `0002` and `0003` use `if not exists` / `drop … if exists` throughout. Each was run twice in a row on a local Postgres 16 with no error.

### Undoing a migration

`supabase/rollback/` holds one script per migration. Run them newest first: `rollback_0003.sql`, then `rollback_0002.sql`, then `rollback_0001.sql`.

- `rollback_0003.sql` removes the guards and the summary function. Every row is kept.
- `rollback_0002.sql` makes the Step H columns optional again and brings back an empty mood column, so an app version from before Step H can write. Every row is kept.
- `rollback_0001.sql` **removes the four tables and all account listening data.** Export the tables first (Table editor → Export to CSV) and turn sign-in off before running it.

### Testing the migrations without touching Supabase

`supabase/tests/step_h_checks.sql` runs checks H1–H11 against a local Postgres, inside a transaction that is rolled back:

- row isolation between users;
- the 60-second rule;
- completed vs unlimited;
- no `feel` column;
- one row per `client_key`;
- tombstones;
- `updated_at` set by the server.

`supabase/tests/step_h_guards_checks.sql` runs checks G1–G10 for `0003`: late and stale writes, the clock clamp, the limits (including 20,001 rows refused), the whole-account summary in a time zone, and that one account's summary never sees another's rows.

Run both after `0001`, `0002` and `0003` on a scratch database with stub `auth` schema and roles. Never run them against the production project.

### What stays on the device only

- Mood and check-ins (`echo:moods`, `echo:checkin`). They are never uploaded and never sent to analytics.
- The short Recently played list (`echo:recent`): every play, even 10 seconds. It stays on each device.

### What syncs for signed-in users

- History of sessions with 60 seconds or more of real playback.
- Saved frequencies, including removals.
- Resume point and breathing streak.
- The account's session total.

Each session has one id (`client_key`) from the moment it starts, so a retry or a second device never creates a duplicate.

Reliability rules (Step H review):

- **24 hours per row.** When a session reaches 24 h of real playback, its row closes as "no time limit" and the sound goes on in a new row. Older over-long sessions on a device are split the same way on the next start. Nothing is lost.
- **One bad row never blocks the rest.** If the account refuses a batch for a data reason, the app sends the rows one by one. A row still refused stays on the device, marked, and is not sent again and again. Network and server errors keep the normal retry (15 s, 1 min, then every 5 min).
- **Honest status.** The profile says "synced" only when every write and read worked and nothing is held back. Refused sessions, the account limit and sessions the browser could not store are named.
- **Storage full.** A session the browser refuses to store is kept in memory for that page and still uploaded for a signed-in account; the person is told once. The app asks the browser to keep its storage (`navigator.storage.persist()`) where no prompt appears.
- **Resume point.** Each side keeps the time of its last change; the newer one wins. Finishing a session writes a dated "nothing to resume" row, so an older device cannot bring a finished session back.

### Shared devices and deletion

- **Signing out with something not yet uploaded:** the player is stopped first (its last seconds are saved), one more upload is tried, and what is still waiting is kept apart on that device. It uploads the next time the same account signs in there. Another account signing in on that device never sees or receives it. If the device has no storage left to keep it apart, nothing is deleted: the person can stay signed in or choose "Sign out anyway".
- **Sign-in ends while sound plays** (signed out elsewhere, or expired): the sound goes on. The session keeps its account: its saves go to that account's set-aside list, never to the guest history and never to another account.
- **Deleting the account when the sign-in cannot be removed:** the history is deleted, the person is told the sign-in still exists, stays signed in and can try again. Nothing more is synced in the meantime.
- **Deleting the account:**
  - removes its server rows in all four tables and the auth user;
  - offline or on failure, nothing is deleted and the app says so.

## 2. Turn on sign-in

Authentication, then Providers.

- Google: on. In Google Cloud, create an OAuth client (the Google Cloud free tier is enough). Authorized redirect URI: `https://nomtmlidkuhkllniaytu.supabase.co/auth/v1/callback`. Copy the client id and secret into the Supabase Google provider. The app uses a full-page redirect, not a popup.
- Email: on, so a person can request a sign-in code or link. Leave passwords off. The app has no password field. The app asks for the code first (a link opens in Safari, not in the home-screen app), so the Magic Link email template must include `{{ .Token }}` as well as the link.

Authentication, then URL configuration.

- Site URL: `https://www.echo11.space`
- Redirect URLs:
  - `https://www.echo11.space/**`
  - `https://echo11.space/**`
  - `https://*-shira-sarids-projects.vercel.app/**`
  - `http://127.0.0.1:8765/**` (only if you try sign-in on a local server)
  - `http://localhost:3000/**`

If the dashboard rejects the wildcard, add the exact preview URL instead.

## 3. Vercel environment variables

Add these for Preview first. Production only after the launch is approved. Do not commit them.

| Name | Where it is read | Value |
| --- | --- | --- |
| `SUPABASE_URL` | server, `/api/supabase-config` | `https://nomtmlidkuhkllniaytu.supabase.co` |
| `SUPABASE_ANON_KEY` | server, then sent to the browser as the public anon key | Project Settings, API, the `anon` `public` key |
| `SUPABASE_SERVICE_ROLE_KEY` | server only, `/api/delete-account` | Project Settings, API, the `service_role` key |
| `ECHO_AUTH_METHODS` | server, `/api/supabase-config` | `google` first. Add `email` only after custom SMTP works (section 4) |

`SUPABASE_SERVICE_ROLE_KEY` never goes to the browser and is not in the config route. It is what lets "Delete my account and history" remove the auth user. The listening rows are removed first with the person's own token, under Row Level Security. If the service role key is not set yet, those rows are still removed and the device is cleared, and the route answers `server_key_missing`. The auth user then remains until the key is added or you delete the user in the Supabase dashboard.

Redeploy after saving the variables. A deploy with the variables missing is safe: guests keep the app they have today.

## 4. What the free plan does not include

Nothing in this change needs a paid Supabase tier. Do not turn on Point-in-Time Recovery, read replicas, log drains, branching, or SAML SSO.

Google sign-in and email codes/links are part of the free plan.

Email (checked against Supabase's docs, Dec 2026): the built-in mailer delivers only to addresses on the project's team (the organization's Team tab), and is limited to 2 messages an hour on every plan. So `email` must stay out of `ECHO_AUTH_METHODS` until a custom SMTP server is connected. Custom SMTP works on the Free plan; the sending service itself may have its own free tier or cost, so choose it separately.

Leaked-password protection is a Pro-plan feature, and the app has no passwords. Leave it off.

## 5. Google consent screen

Without brand verification, Google's consent screen names the Supabase address (`nomtmlidkuhkllniaytu.supabase.co`) instead of Echo.11. A Supabase custom domain would fix that but is a paid add-on, so it is not part of this setup. Brand verification is free and only covers the name and logo, because the app asks for basic sign-in scopes (`openid`, `email`, `profile`), not sensitive ones. Google asks that the home page and privacy policy sit on a domain you have verified in Google Search Console (`echo11.space`), and that the privacy link on the home page matches the one on the consent screen. While the app is in Testing, only listed test users can sign in. Check the current rules in the Google Auth Platform's Branding and Verification pages before submitting.
