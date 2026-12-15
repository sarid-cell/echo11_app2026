-- Checks G1–G10 for migration 0003. LOCAL throwaway Postgres only (never the production project). Rolled back at the end.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.test'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.test');
-- 620 days in a row for A, one 10-minute session a day, ending today (inserted as the owner, before RLS applies)
insert into public.listening_history (user_id, client_key, name, minutes, listened_seconds, planned_seconds, status, listened_at, ended_at)
select '00000000-0000-0000-0000-00000000000a', 'day-' || i, 'Alpha Clarity', 10, 600, 600, 'completed',
       date_trunc('day', now() at time zone 'Asia/Jerusalem') at time zone 'Asia/Jerusalem' + interval '12 hours' - i * interval '1 day',
       date_trunc('day', now() at time zone 'Asia/Jerusalem') at time zone 'Asia/Jerusalem' + interval '12 hours 10 minutes' - i * interval '1 day'
from generate_series(0, 619) i;

create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, true); execute 'set local role authenticated'; end $$;
create or replace function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if cond then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
create or replace function pg_temp.rejects(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'PASS %', label; return; end;
  raise exception 'FAIL % (accepted)', label;
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');

-- G1 a late, older copy of a session does not replace the newer one
insert into public.listening_history (user_id, client_key, name, minutes, listened_seconds, planned_seconds, status, listened_at, ended_at)
values (auth.uid(), 'race', 'Alpha Clarity', 15, 900, 900, 'completed', now() - interval '1 hour', now())
on conflict (user_id, client_key) do update set listened_seconds = excluded.listened_seconds, status = excluded.status;
insert into public.listening_history (user_id, client_key, name, minutes, listened_seconds, planned_seconds, status, listened_at, ended_at)
values (auth.uid(), 'race', 'Alpha Clarity', 2, 120, 900, 'in_progress', now() - interval '1 hour', now())
on conflict (user_id, client_key) do update set listened_seconds = excluded.listened_seconds, status = excluded.status;
select pg_temp.check((select listened_seconds = 900 and status = 'completed' from public.listening_history where client_key = 'race'), 'G1 late older upload ignored (900 s completed kept)');

-- G2 normal progress still updates (90 s in progress -> 900 s completed)
insert into public.listening_history (user_id, client_key, name, minutes, listened_seconds, planned_seconds, status, listened_at, ended_at)
values (auth.uid(), 'grow', 'Theta Drift', 2, 90, 900, 'in_progress', now() - interval '20 minutes', now())
on conflict (user_id, client_key) do update set listened_seconds = excluded.listened_seconds, status = excluded.status;
insert into public.listening_history (user_id, client_key, name, minutes, listened_seconds, planned_seconds, status, listened_at, ended_at)
values (auth.uid(), 'grow', 'Theta Drift', 15, 900, 900, 'completed', now() - interval '20 minutes', now())
on conflict (user_id, client_key) do update set listened_seconds = excluded.listened_seconds, status = excluded.status;
select pg_temp.check((select listened_seconds = 900 and status = 'completed' from public.listening_history where client_key = 'grow'), 'G2 newer progress is stored');

-- G3 saved frequency: an older write cannot undo a newer removal; a newer save can
insert into public.bookmarks (user_id, name, deleted_at, updated_at) values (auth.uid(), 'Theta Drift', now(), now())
on conflict (user_id, name) do update set deleted_at = excluded.deleted_at, updated_at = excluded.updated_at;
insert into public.bookmarks (user_id, name, deleted_at, updated_at) values (auth.uid(), 'Theta Drift', null, now() - interval '2 days')
on conflict (user_id, name) do update set deleted_at = excluded.deleted_at, updated_at = excluded.updated_at;
select pg_temp.check((select deleted_at is not null from public.bookmarks where name = 'Theta Drift'), 'G3a older "saved" write ignored, removal kept');
insert into public.bookmarks (user_id, name, deleted_at, updated_at) values (auth.uid(), 'Theta Drift', null, now() + interval '1 second')
on conflict (user_id, name) do update set deleted_at = excluded.deleted_at, updated_at = excluded.updated_at;
select pg_temp.check((select deleted_at is null from public.bookmarks where name = 'Theta Drift'), 'G3b a newer save is applied');

-- G4 a device clock 10 years fast is pulled back to now
insert into public.bookmarks (user_id, name, deleted_at, updated_at) values (auth.uid(), 'Alpha Clarity', null, now() + interval '10 years')
on conflict (user_id, name) do update set deleted_at = excluded.deleted_at, updated_at = excluded.updated_at;
select pg_temp.check((select updated_at <= now() + interval '5 minutes' from public.bookmarks where name = 'Alpha Clarity'), 'G4 future time clamped to now');

-- G5 resume point: the newer one wins
insert into public.resume_state (user_id, name, elapsed, session_seconds, updated_at) values (auth.uid(), 'Gamma Insight', 600, 900, now())
on conflict (user_id) do update set name = excluded.name, elapsed = excluded.elapsed, updated_at = excluded.updated_at;
insert into public.resume_state (user_id, name, elapsed, session_seconds, updated_at) values (auth.uid(), 'Gamma Insight', 300, 900, now() - interval '1 hour')
on conflict (user_id) do update set name = excluded.name, elapsed = excluded.elapsed, updated_at = excluded.updated_at;
select pg_temp.check((select elapsed = 600 from public.resume_state), 'G5 older resume point ignored');

-- G6 limits
select pg_temp.rejects($$insert into public.listening_history (user_id, client_key, name, minutes, listened_seconds, status, listened_at) values (auth.uid(), 'big', repeat('x', 200000), 1, 60, 'stopped', now())$$, 'G6a 200,000-character name rejected');
select pg_temp.rejects($$insert into public.bookmarks (user_id, name) values (auth.uid(), repeat('y', 81))$$, 'G6b 81-character bookmark rejected');
select pg_temp.rejects($$update public.resume_state set elapsed = -5, updated_at = now() + interval '1 second'$$, 'G6c negative resume time rejected');
select pg_temp.rejects($$insert into public.breath_streak (user_id, days, last_day) values (auth.uid(), 3, 'not a date')$$, 'G6d bad breathing date rejected');
select pg_temp.rejects($$insert into public.listening_history (user_id, client_key, name, minutes, listened_seconds, status, listened_at) values (auth.uid(), 'fut', 'Alpha Clarity', 1, 60, 'stopped', now() + interval '5 years')$$, 'G6e session 5 years ahead rejected');
insert into public.breath_streak (user_id, days, last_day) values (auth.uid(), 3, to_char(now(), 'YYYY-MM-DD'));
select pg_temp.check(true, 'G6f a real breathing streak is accepted');

-- G7 whole-account summary (620 days + 2 test sessions today), in the person's own time zone
select pg_temp.check((select sessions = 622 and best_streak = 620 and current_streak = 620 and active_days = 620 from public.listening_summary('Asia/Jerusalem')),
  'G7a summary covers the whole account: ' || (select format('%s sessions, %s days, streak %s, best %s', sessions, active_days, current_streak, best_streak) from public.listening_summary('Asia/Jerusalem')));
select pg_temp.check((select sessions = 622 from public.listening_summary('Not/AZone')), 'G7b unknown time zone falls back to UTC, no error');
select pg_temp.check((select last_active_day = (now() at time zone 'Asia/Jerusalem')::date from public.listening_summary('Asia/Jerusalem')), 'G7c last day listened is today, in the person''s time zone');

-- G8 the summary only sees the caller's rows
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check((select sessions = 0 and best_streak = 0 from public.listening_summary('UTC')), 'G8 another account sees 0 sessions');

-- G9 row limit per account (20,000)
select pg_temp.rejects($$insert into public.listening_history (user_id, client_key, name, minutes, listened_seconds, status, listened_at)
  select auth.uid(), 'bulk-' || i, 'Alpha Clarity', 1, 60, 'stopped', now() - i * interval '1 minute' from generate_series(1, 20001) i$$, 'G9 20,001 rows for one account rejected');
insert into public.listening_history (user_id, client_key, name, minutes, listened_seconds, status, listened_at)
  select auth.uid(), 'ok-' || i, 'Alpha Clarity', 1, 60, 'stopped', now() - i * interval '1 minute' from generate_series(1, 200) i;
select pg_temp.check((select count(*) = 200 from public.listening_history), 'G9b a normal 200-row upload is accepted');

-- G10 anon cannot call the summary
reset role;
set local role anon;
select pg_temp.rejects($$select * from public.listening_summary('UTC')$$, 'G10 anon cannot call listening_summary');
rollback;
