-- Step H checks (H1–H11). Run against a LOCAL database only (Supabase CLI local stack, or a
-- throwaway Postgres), after 0001 and 0002. Throwaway users, no real records. Every check
-- runs inside a transaction that is rolled back; a failed check raises an exception.
begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.test'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.test');

create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(u, ''), true);
  if u is null then execute 'set local role anon'; else execute 'set local role authenticated'; end if;
end $$;

create or replace function pg_temp.expect_error(stmt text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'PASS %', label;
    return;
  end;
  raise exception 'FAIL % (no error)', label;
end $$;

-- H1 a person writes their own row; the same id twice is one row (retry / second device)
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.listening_history (user_id, client_key, name, minutes, listened_seconds, planned_seconds, status, listened_at, ended_at)
values (auth.uid(), 'entry-1', 'Alpha Clarity', 2, 90, 900, 'in_progress', now(), now())
on conflict (user_id, client_key) do update set listened_seconds = excluded.listened_seconds, status = excluded.status;
insert into public.listening_history (user_id, client_key, name, minutes, listened_seconds, planned_seconds, status, listened_at, ended_at)
values (auth.uid(), 'entry-1', 'Alpha Clarity', 15, 900, 900, 'completed', now(), now())
on conflict (user_id, client_key) do update set listened_seconds = excluded.listened_seconds, status = excluded.status;
do $$ begin
  if (select count(*) from public.listening_history where client_key = 'entry-1') <> 1 then raise exception 'FAIL H1 duplicate row'; end if;
  if (select status from public.listening_history where client_key = 'entry-1') <> 'completed' then raise exception 'FAIL H1 not updated'; end if;
  raise notice 'PASS H1 own row, same id twice = one row';
end $$;

-- H2 no row for another person
select pg_temp.expect_error($$insert into public.listening_history (user_id, client_key, name, listened_seconds, status, listened_at)
  values ('00000000-0000-0000-0000-00000000000b', 'x', 'Alpha Clarity', 90, 'stopped', now())$$, 'H2 cannot write a row for someone else');

-- H3 less than 60 s, a bad status, "completed" without a planned length: refused
select pg_temp.expect_error($$insert into public.listening_history (user_id, client_key, name, listened_seconds, status, listened_at)
  values (auth.uid(), 'short', 'Alpha Clarity', 59, 'stopped', now())$$, 'H3a under 60 seconds refused');
select pg_temp.expect_error($$insert into public.listening_history (user_id, client_key, name, listened_seconds, status, listened_at)
  values (auth.uid(), 'bad', 'Alpha Clarity', 90, 'great', now())$$, 'H3b unknown status refused');
select pg_temp.expect_error($$insert into public.listening_history (user_id, client_key, name, listened_seconds, planned_seconds, status, listened_at)
  values (auth.uid(), 'nolimit', 'Alpha Clarity', 1200, null, 'completed', now())$$, 'H3c no-limit session cannot be completed');

-- H4 the mood column is gone
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'listening_history' and column_name = 'feel')
  then raise exception 'FAIL H4 feel column still there'; end if;
  raise notice 'PASS H4 no mood column';
end $$;

-- H5 bookmarks: a removal is kept as a dated row
insert into public.bookmarks (user_id, name, deleted_at, updated_at) values (auth.uid(), 'Theta Drift', null, now())
on conflict (user_id, name) do update set deleted_at = excluded.deleted_at, updated_at = excluded.updated_at;
insert into public.bookmarks (user_id, name, deleted_at, updated_at) values (auth.uid(), 'Theta Drift', now(), now())
on conflict (user_id, name) do update set deleted_at = excluded.deleted_at, updated_at = excluded.updated_at;
do $$ begin
  if (select count(*) from public.bookmarks where deleted_at is not null) <> 1 then raise exception 'FAIL H5'; end if;
  raise notice 'PASS H5 removal kept as a tombstone';
end $$;

-- H6 another person sees nothing of A's, and cannot change or delete it
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  if (select count(*) from public.listening_history) <> 0 or (select count(*) from public.bookmarks) <> 0 then raise exception 'FAIL H6 B can read A'; end if;
  update public.listening_history set listened_seconds = 61;
  delete from public.listening_history;
  delete from public.bookmarks;
  raise notice 'PASS H6 B reads nothing of A';
end $$;

-- H7 logged-out visitors: no access at all
select pg_temp.as_user(null);
select pg_temp.expect_error($$select count(*) from public.listening_history$$, 'H7a anon cannot read history');
select pg_temp.expect_error($$select count(*) from public.bookmarks$$, 'H7b anon cannot read bookmarks');

-- H8 A's data survived B's update/delete attempts
reset role;
do $$ begin
  if (select listened_seconds from public.listening_history where client_key = 'entry-1') <> 900 then raise exception 'FAIL H8 changed by B'; end if;
  if (select count(*) from public.bookmarks) <> 1 then raise exception 'FAIL H8 bookmark deleted by B'; end if;
  raise notice 'PASS H8 B could not change or delete A''s rows';
end $$;

-- H9 A cannot move a row to B
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($$update public.listening_history set user_id = '00000000-0000-0000-0000-00000000000b'$$, 'H9 cannot hand a row to someone else');

-- H10 the server sets updated_at itself (a time sent by the app is ignored)
reset role;
do $$ begin
  update public.listening_history set minutes = 15, updated_at = '2000-01-01' where client_key = 'entry-1';
  if (select updated_at from public.listening_history where client_key = 'entry-1') < now() - interval '1 minute' then raise exception 'FAIL H10'; end if;
  raise notice 'PASS H10 updated_at set by the server';
end $$;

-- H11 deleting the account removes every row
delete from auth.users where id = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  if (select count(*) from public.listening_history) + (select count(*) from public.bookmarks) <> 0 then raise exception 'FAIL H11 rows left'; end if;
  raise notice 'PASS H11 account deletion removes history and bookmarks';
end $$;

rollback;
