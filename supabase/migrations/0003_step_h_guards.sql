-- Step H reliability guards. NOT APPLIED. Apply after 0001 and 0002, and only with approval.
-- Free plan only, no extensions. Safe to run twice. Rollback: supabase/rollback/rollback_0003.sql.
--
-- What it adds (each item answers a finding of the Step H reliability review):
--   1. Late or stale writes never replace newer data (history, saved frequencies, resume point,
--      breathing streak). Times more than 5 minutes in the future are pulled back to now.
--   2. Size limits, so a modified app cannot fill the free database.
--   3. listening_summary(tz): totals and streaks over the WHOLE account, not just the 500
--      sessions a device keeps, plus the last day listened (so a device can draw the current
--      streak). Runs as the signed-in person (row-level security applies).
--   4. Policies use (select auth.uid()), which Postgres evaluates once per query, not per row.

begin;

-- ── 1a. History: an upload never lowers listened seconds or undoes "completed" ──────────────
create or replace function public.listening_history_keep_newer() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.listened_seconds < old.listened_seconds
     or (old.status = 'completed' and new.status <> 'completed') then
    return old;              -- a late copy of an older state: keep what is stored
  end if;
  return new;
end $$;

drop trigger if exists listening_history_a_keep_newer on public.listening_history;
create trigger listening_history_a_keep_newer
  before update on public.listening_history
  for each row execute function public.listening_history_keep_newer();

-- ── 1b. Saved frequencies, resume point, breathing streak: the newer change wins ────────────
create or replace function public.keep_newer_change() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.updated_at is null or new.updated_at > now() + interval '5 minutes' then
    new.updated_at := now();  -- a device clock running fast cannot block later changes
  end if;
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return old;               -- older than what is stored: ignore
  end if;
  return new;
end $$;

drop trigger if exists bookmarks_keep_newer on public.bookmarks;
create trigger bookmarks_keep_newer
  before insert or update on public.bookmarks
  for each row execute function public.keep_newer_change();

drop trigger if exists resume_state_keep_newer on public.resume_state;
create trigger resume_state_keep_newer
  before insert or update on public.resume_state
  for each row execute function public.keep_newer_change();

drop trigger if exists breath_streak_keep_newer on public.breath_streak;
create trigger breath_streak_keep_newer
  before insert or update on public.breath_streak
  for each row execute function public.keep_newer_change();

-- ── 2. Size and range limits (the app already sends values inside these) ────────────────────
alter table public.listening_history
  drop constraint if exists listening_history_text_check,
  add constraint listening_history_text_check
    check (char_length(name) between 1 and 80
           and (hz is null or char_length(hz) <= 40)
           and (category is null or char_length(category) <= 40)),
  drop constraint if exists listening_history_time_check,
  add constraint listening_history_time_check
    check (listened_at <= now() + interval '1 day'
           and (ended_at is null or ended_at >= listened_at));

alter table public.bookmarks
  drop constraint if exists bookmarks_name_check,
  add constraint bookmarks_name_check check (char_length(name) between 1 and 80);

alter table public.resume_state
  drop constraint if exists resume_state_values_check,
  add constraint resume_state_values_check
    check ((name is null or char_length(name) <= 80)
           and (hz is null or char_length(hz) <= 40)
           and (category is null or char_length(category) <= 40)
           and (elapsed is null or elapsed between 0 and 86400)
           and (session_seconds is null or session_seconds between 0 and 86400));

alter table public.breath_streak
  drop constraint if exists breath_streak_values_check,
  add constraint breath_streak_values_check
    check (days between 0 and 100000
           and (last_day is null or last_day ~ '^\d{4}-\d{2}-\d{2}$'));

-- at most 20,000 history rows and 200 saved frequencies per person (about 4 MB);
-- checked once per upload, not once per row
create or replace function public.limit_rows_per_user() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  lim integer := tg_argv[0]::integer;
  over_user uuid;
begin
  if tg_table_name = 'listening_history' then
    select u.user_id into over_user
      from (select distinct user_id from inserted) u
     where (select count(*) from public.listening_history h where h.user_id = u.user_id) > lim
     limit 1;
  else
    select u.user_id into over_user
      from (select distinct user_id from inserted) u
     where (select count(*) from public.bookmarks b where b.user_id = u.user_id) > lim
     limit 1;
  end if;
  if over_user is not null then
    raise exception 'row limit reached for this account' using errcode = '54000';
  end if;
  return null;
end $$;

drop trigger if exists listening_history_row_limit on public.listening_history;
create trigger listening_history_row_limit
  after insert on public.listening_history
  referencing new table as inserted
  for each statement execute function public.limit_rows_per_user('20000');

drop trigger if exists bookmarks_row_limit on public.bookmarks;
create trigger bookmarks_row_limit
  after insert on public.bookmarks
  referencing new table as inserted
  for each statement execute function public.limit_rows_per_user('200');

-- ── 3. Whole-account totals and streaks, by the person's own calendar day ───────────────────
drop function if exists public.listening_summary(text);   -- lets a later version change the result columns
create function public.listening_summary(tz text default 'UTC')
  returns table (sessions bigint, listened_seconds bigint, first_listened_at timestamptz,
                 active_days bigint, current_streak integer, best_streak integer,
                 last_active_day date)
  language plpgsql
  stable
  security invoker
  set search_path = ''
as $$
declare
  today date;
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = tz) then
    tz := 'UTC';
  end if;
  today := (now() at time zone tz)::date;
  return query
  with mine as (
    select h.listened_at, h.listened_seconds
      from public.listening_history h
     where h.user_id = (select auth.uid())
  ), days as (
    select distinct (m.listened_at at time zone tz)::date as d from mine m
  ), runs as (
    select min(d) as first_day, max(d) as last_day, count(*)::integer as n
      from (select d, d - (row_number() over (order by d))::integer as grp from days) g
     group by grp
  )
  select (select count(*) from mine),
         (select coalesce(sum(m.listened_seconds), 0)::bigint from mine m),
         (select min(m.listened_at) from mine m),
         (select count(*) from days),
         coalesce((select r.n from runs r where r.last_day >= today - 1 order by r.last_day desc limit 1), 0),
         coalesce((select max(r.n) from runs r), 0),
         (select max(d) from days);
end $$;

revoke all on function public.listening_summary(text) from public, anon;
grant execute on function public.listening_summary(text) to authenticated;

-- ── 4. Policies: same rules as 0001, auth.uid() evaluated once per query ────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['listening_history', 'bookmarks', 'resume_state', 'breath_streak'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_update_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete_own', t);
    execute format('create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()))', t || '_select_own', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (user_id = (select auth.uid()))', t || '_insert_own', t);
    execute format('create policy %I on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t || '_update_own', t);
    execute format('create policy %I on public.%I for delete to authenticated using (user_id = (select auth.uid()))', t || '_delete_own', t);
  end loop;
end $$;

commit;
