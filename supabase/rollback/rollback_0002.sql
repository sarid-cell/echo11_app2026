-- Undo 0002 so an app version from before Step H can write again. Keeps every row and the
-- new columns' values (they are only made optional). Run rollback_0003.sql first if 0003 is on.
-- The mood column comes back empty: mood was never stored on the server.
begin;
drop trigger if exists listening_history_touch on public.listening_history;
drop function if exists public.touch_updated_at();
alter table public.listening_history
  drop constraint if exists listening_history_seconds_check,
  drop constraint if exists listening_history_planned_check,
  drop constraint if exists listening_history_status_check,
  drop constraint if exists listening_history_completed_check,
  drop constraint if exists listening_history_key_check,
  alter column listened_seconds drop not null,
  alter column status drop not null,
  alter column status drop default,
  add column if not exists feel text;
commit;
-- Optional, removes data (only after an export): drop the Step H columns as well.
-- alter table public.listening_history drop column listened_seconds, drop column planned_seconds,
--   drop column status, drop column ended_at, drop column updated_at;
-- alter table public.bookmarks drop column deleted_at, drop column updated_at;
