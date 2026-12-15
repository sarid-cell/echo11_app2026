-- Step H: listening history with real listening time, and saved frequencies that remember removals.
-- FOR REVIEW ONLY. Not applied anywhere. Apply after 0001_listening_history.sql, and only with approval.
--
-- Read-only check, 15 Dec 2026, project nomtmlidkuhkllniaytu ("echo11.app"):
--   listening_history does not exist there (0001 was never applied), so no `feel` data was ever stored.
--   The paused project "Echo11.space app" could not be checked without restoring it.
-- The guard below stops this migration if any mood data is found, instead of deleting it.
--
-- Free plan only. No extensions. Row-level security is unchanged: owner-only, as in 0001.

begin;

-- 1. Mood stays on the device. Refuse to drop the column if anything was ever written to it.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'listening_history' and column_name = 'feel'
  ) then
    if exists (select 1 from public.listening_history where feel is not null) then
      raise exception 'listening_history.feel has data. Stop and review before dropping it.';
    end if;
    alter table public.listening_history drop column feel;
  end if;
end $$;

-- 2. Real listening time, planned length, status and end time.
alter table public.listening_history
  add column if not exists listened_seconds integer,
  add column if not exists planned_seconds integer,
  add column if not exists status text,
  add column if not exists ended_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

-- rows written before Step H (if any): minutes were the planned length of a finished session
update public.listening_history
  set listened_seconds = least(86400, greatest(60, coalesce(minutes, 1) * 60)),
      planned_seconds = coalesce(planned_seconds, least(86400, greatest(60, coalesce(minutes, 1) * 60))),
      status = coalesce(status, 'completed'),
      ended_at = coalesce(ended_at, listened_at)
  where listened_seconds is null;

alter table public.listening_history
  alter column listened_seconds set not null,
  alter column status set not null,
  alter column status set default 'stopped';

-- Only sessions with at least 60 seconds of real listening belong here (one day at most).
-- "No time limit" sessions have no planned length and are never "completed".
alter table public.listening_history
  drop constraint if exists listening_history_seconds_check,
  add constraint listening_history_seconds_check
    check (listened_seconds between 60 and 86400),
  drop constraint if exists listening_history_planned_check,
  add constraint listening_history_planned_check
    check (planned_seconds is null or planned_seconds between 60 and 86400),
  drop constraint if exists listening_history_status_check,
  add constraint listening_history_status_check
    check (status in ('in_progress', 'completed', 'stopped', 'unlimited')),
  drop constraint if exists listening_history_completed_check,
  add constraint listening_history_completed_check
    check (status <> 'completed' or planned_seconds is not null),
  drop constraint if exists listening_history_key_check,
  add constraint listening_history_key_check
    check (char_length(client_key) between 1 and 80);

-- unique (user_id, client_key) from 0001 is what makes a repeated upload update one row, never add a second.

create or replace function public.touch_updated_at() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists listening_history_touch on public.listening_history;
create trigger listening_history_touch
  before update on public.listening_history
  for each row execute function public.touch_updated_at();

-- 3. Saved frequencies: a removal is a dated row (deleted_at), not a missing row,
--    so another device cannot bring a removed frequency back.
alter table public.bookmarks
  add column if not exists deleted_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

commit;
