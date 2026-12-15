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

**Release gate:** sign-in stays off until both files below have been reviewed, approved and run, in this order. The app's Step H code writes columns that exist only after `0002`. If sign-in is turned on without them, every history upload fails. Nothing is lost, because sessions wait on the device, but nothing syncs either.

In the Supabase dashboard, open SQL Editor and run each whole file:

1. `supabase/migrations/0001_listening_history.sql`
2. `supabase/migrations/0002_step_h_history.sql`

`0001` creates four tables (`listening_history`, `bookmarks`, `resume_state`, `breath_streak`). Each row has `user_id` pointing at `auth.users`. Row Level Security is on and forced. The `anon` and `public` roles have no access. The `authenticated` role can select, insert, update, and delete only rows where `user_id = auth.uid()`. There is no public read.

`0002` (Step H) does the following:

- **Mood leaves the server.** It drops the `feel` column. A guard stops the whole migration, and changes nothing, if any row has a value in `feel`. A read-only check on 2026-12-15 found that `listening_history` did not exist yet in the active project, so no mood was ever stored.
- **New columns:** `listened_seconds`, `planned_seconds` (empty for sessions with no time limit), `status`, `ended_at` and `updated_at`. Checks enforce the rules:
  - only sessions with at least 60 seconds of real playback;
  - `status` is one of in_progress, completed, stopped or unlimited;
  - "completed" needs a planned length;
  - `client_key` is at most 80 characters.
- **Removals sync between devices:** `bookmarks` gets `deleted_at` and `updated_at`, so removing a saved frequency on one device removes it on the others.

Both files are safe to run twice.

### Testing the migrations without touching Supabase

`supabase/tests/step_h_checks.sql` runs checks H1–H11 against a local Postgres, inside a transaction that is rolled back:

- row isolation between users;
- the 60-second rule;
- completed vs unlimited;
- no `feel` column;
- one row per `client_key`;
- tombstones;
- `updated_at` set by the server.

Run it after `0001` and `0002` on a scratch database with stub `auth` schema and roles. Never run it against the production project.

### What stays on the device only

- Mood and check-ins (`echo:moods`, `echo:checkin`). They are never uploaded and never sent to analytics.
- The short Recently played list (`echo:recent`): every play, even 10 seconds. It stays on each device.

### What syncs for signed-in users

- History of sessions with 60 seconds or more of real playback.
- Saved frequencies, including removals.
- Resume point and breathing streak.
- The account's session total.

Each session has one id (`client_key`) from the moment it starts, so a retry or a second device never creates a duplicate.

### Shared devices and deletion

- **Signing out with something not yet uploaded:** it is kept apart on that device and uploads the next time the same account signs in there. Another account signing in on that device never sees or receives it.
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
